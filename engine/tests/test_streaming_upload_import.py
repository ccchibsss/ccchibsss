import csv
import pathlib
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'engine'))
import uc_engine as E


class StreamingUploadImportTests(unittest.TestCase):
    def test_path_csv_rows_match_byte_parser(self):
        text = 'Артикул;Бренд;Название\r\nA-1;CTR;Втулка клапана\r\nA-2;CTR;"Деталь; с точкой"\r\n'
        with tempfile.TemporaryDirectory() as td:
            path = pathlib.Path(td) / 'source.csv'
            path.write_text(text, encoding='utf-8-sig')
            from_path = list(E.iter_raw_file_rows(path.name, str(path)))
            from_bytes = list(E.iter_raw_file_rows(path.name, path.read_bytes()))
        self.assertEqual(from_path, from_bytes)
        self.assertEqual(from_path[2][2], 'Деталь; с точкой')

    def test_streaming_import_and_enrich_only(self):
        with tempfile.TemporaryDirectory() as td:
            root = pathlib.Path(td)
            db_path = root / 'test.db'
            with patch.object(E, 'DB_PATH', db_path), patch.object(E, 'DATA', root):
                conn = E.db()
                try:
                    base = root / 'base.csv'
                    base.write_text(
                        'Артикул;Бренд;Название;Цена;Себестоимость\n'
                        'A-1;CTR;Втулка;150.03;150.03\n', encoding='utf-8-sig')
                    base_map = [
                        {'src':'Артикул','field':'article','enabled':True},
                        {'src':'Бренд','field':'brand','enabled':True},
                        {'src':'Название','field':'name','enabled':True},
                        {'src':'Цена','field':'price','enabled':True},
                        {'src':'Себестоимость','field':'cost','enabled':True},
                    ]
                    result = E.import_file_path(conn, base.name, str(base), mapping=base_map)
                    self.assertEqual(result['imported'], 1)
                    extra = root / 'extra.csv'
                    extra.write_text(
                        'Артикул;Бренд;Тип Ozon\n'
                        'A1;CTR;Втулка клапана\n'
                        'NO-SKU;CTR;Не добавлять\n', encoding='utf-8-sig')
                    extra_map = [
                        {'src':'Артикул','field':'article','enabled':True},
                        {'src':'Бренд','field':'brand','enabled':True},
                        {'src':'Тип Ozon','field':'ozon_type','enabled':True},
                    ]
                    result = E.import_file_path(conn, extra.name, str(extra), enrich_only=True, mapping=extra_map)
                    self.assertTrue(result['streaming'])
                    self.assertEqual(result['imported'], 1)
                    self.assertEqual(result['skipped_outside_price'], 1)
                    row = conn.execute('SELECT article,brand,name,price,cost,ozon_type FROM products').fetchone()
                    self.assertEqual(tuple(row), ('A-1','CTR','Втулка',150.03,150.03,'Втулка клапана'))
                finally:
                    conn.close()

    def test_zip_import_extracts_one_member_to_disk_then_streams(self):
        import zipfile
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td)
            with patch.object(E,'DB_PATH',root/'zip.db'), patch.object(E,'DATA',root):
                conn=E.db()
                try:
                    archive=root/'items.zip'
                    with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_DEFLATED) as z:
                        z.writestr('nested/items.csv','Артикул;Бренд;Название\nZ-1;CTR;Деталь\n')
                    mapping=[{'src':'Артикул','field':'article','enabled':True},
                             {'src':'Бренд','field':'brand','enabled':True},
                             {'src':'Название','field':'name','enabled':True}]
                    result=E.import_file_path(conn,archive.name,str(archive),mapping=mapping)
                    self.assertEqual(result['imported'],1)
                    self.assertEqual(tuple(conn.execute('SELECT article,name FROM products').fetchone()),('Z-1','Деталь'))
                    with zipfile.ZipFile(archive,'w') as z:
                        z.writestr('one.csv','Артикул;Бренд\nA;B\n')
                        z.writestr('two.csv','Артикул;Бренд\nC;D\n')
                    with self.assertRaisesRegex(ValueError,'ровно один'):
                        E.import_file_path(conn,archive.name,str(archive),mapping=mapping)
                finally:conn.close()

    def test_sql_catalog_range_page_reads_only_requested_rows_and_rebases_types(self):
        import json,threading,urllib.request
        from http.server import ThreadingHTTPServer
        with tempfile.TemporaryDirectory() as td, patch.object(E,'DB_PATH',pathlib.Path(td)/'page.db'), patch.object(E,'DATA',pathlib.Path(td)), patch.object(E,'get_token',return_value='page-token'):
            server=ThreadingHTTPServer(('127.0.0.1',0),E.Handler)
            thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
            base='http://127.0.0.1:'+str(server.server_port)
            def request(path,body=None):
                req=urllib.request.Request(base+path,data=None if body is None else json.dumps(body).encode(),
                    headers={'X-UC-Token':'page-token','Content-Type':'application/json'})
                with urllib.request.urlopen(req,timeout=10) as response:return json.loads(response.read())
            try:
                start=request('/app/catalog',{'action':'begin','base':'','total':3,'metadata':{}})
                encoded,special=E.encode_special([{'article':'a','value':1},{'article':'b','value':float('nan')},{'article':'c','value':3}])
                request('/app/catalog',{'action':'chunk','token':start['token'],'part':0,'chunk':{'rows':encoded,'special_values':special}})
                result=request('/app/catalog',{'action':'commit','token':start['token']})
                page=request('/app/catalog/page?offset=1&limit=1&revision='+result['revision'])
                self.assertEqual(page['rows'],[{'article':'b','value':None}])
                self.assertEqual(page['special_values'][0]['path'],[0,'value'])
                self.assertEqual((page['offset'],page['total']),(1,3))
                qc=sqlite3.connect(':memory:');qc.row_factory=sqlite3.Row
                qt=E.app_catalog_state(qc,'begin',{'base':'','total':3,'metadata':{}})['token']
                E.app_catalog_state(qc,'chunk',{'token':qt,'part':0,'chunk':{'rows':encoded,'special_values':special}})
                qr=E.app_catalog_state(qc,'commit',{'token':qt})
                query=E.app_catalog_query(qc,{'revision':qr['revision'],'q':'b','offset':0,'limit':1000})
                self.assertEqual(query['rownums'],[1]);self.assertEqual(query['rows'][0]['article'],'b')
                self.assertEqual(query['special_values'][0]['path'],[0,'value'])
                ordered=E.app_catalog_query(qc,{'revision':qr['revision'],'offset':0,'limit':3,'sort':'article','dir':-1})
                self.assertEqual([r['article'] for r in ordered['rows']],['c','b','a']);qc.close()
            finally:
                server.shutdown();server.server_close();thread.join(timeout=5)

    def test_parse_endpoint_can_stage_disk_path_without_bytes_buffer(self):
        with tempfile.TemporaryDirectory() as td:
            root=pathlib.Path(td)
            with patch.object(E,'DB_PATH',root/'parse.db'), patch.object(E,'DATA',root):
                conn=E.db()
                try:
                    source=root/'input.csv'
                    source.write_text('Артикул;Бренд\nA-1;CTR\nA-2;CTR\n',encoding='utf-8-sig')
                    result=E.parse_file_bytes(conn,source.name,str(source),catalog_import=True)
                    self.assertEqual(result['total'],2)
                    stored=conn.execute('SELECT COUNT(*) FROM parse_rows WHERE session=?',(result['parse_id'],)).fetchone()[0]
                    self.assertEqual(stored,2)
                finally:conn.close()

    def test_http_upload_receiver_writes_staged_file_in_chunks(self):
        import io
        payload=b'abc123'*500000
        with tempfile.TemporaryDirectory() as td, patch.object(E,'DATA',pathlib.Path(td)):
            handler=type('FakeHandler',(),{'rfile':io.BytesIO(payload)})()
            path=E._receive_upload_to_disk(handler,'large.csv',len(payload))
            try:
                self.assertEqual(pathlib.Path(path).stat().st_size,len(payload))
                self.assertEqual(pathlib.Path(path).read_bytes(),payload)
            finally:pathlib.Path(path).unlink(missing_ok=True)

    def test_stdlib_xlsx_path_reader_streams_sheet_rows(self):
        import zipfile
        package={
            '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>',
            'xl/workbook.xml':'<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>',
            'xl/_rels/workbook.xml.rels':'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml" Type="worksheet"/></Relationships>',
            'xl/sharedStrings.xml':'<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>Артикул</t></si><si><t>Бренд</t></si><si><t>Цена</t></si><si><t>A-1</t></si><si><t>CTR</t></si></sst>',
            'xl/worksheets/sheet1.xml':'<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2" t="s"><v>3</v></c><c r="B2" t="s"><v>4</v></c><c r="C2"><v>150.03</v></c></row></sheetData></worksheet>'
        }
        with tempfile.TemporaryDirectory() as td:
            path=pathlib.Path(td)/'rows.xlsx'
            with zipfile.ZipFile(path,'w',compression=zipfile.ZIP_DEFLATED) as z:
                for name,content in package.items():z.writestr(name,content)
            self.assertEqual(list(E._xlsx_sheet_rows_path(path)),[['Артикул','Бренд','Цена'],['A-1','CTR',150.03]])


if __name__ == '__main__':
    unittest.main()

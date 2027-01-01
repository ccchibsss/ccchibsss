"""Regression probes from the full import/export audit (real SQLite and files)."""
import io,json,pathlib,sys,tempfile,unittest,zipfile
from unittest.mock import patch
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import uc_engine as E

class ImportExportAudit(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.old=(E.DATA,E.DB_PATH)
        E.DATA=pathlib.Path(self.tmp.name);E.DB_PATH=E.DATA/'audit.db'
        self.c=E.db()
    def tearDown(self):
        self.c.close();E.DATA,E.DB_PATH=self.old;self.tmp.cleanup()
    def zip(self,files):
        out=io.BytesIO()
        with zipfile.ZipFile(out,'w') as z:
            for name,data in files:z.writestr(name,data)
        return out.getvalue()
    def test_zip_late_failure_rolls_back_all_files_and_history(self):
        E.import_rows(self.c,[{'article':'KEEP','price':10}],'seed')
        payload=self.zip([('good.csv',b'article;price\nNEW;20\n'),('broken.xlsx',b'not-xlsx')])
        with patch.object(E,'ensure_free_space'),self.assertRaises(Exception):
            E.import_file_bytes(self.c,'batch.zip',payload)
        self.assertEqual([r[0] for r in self.c.execute('SELECT article FROM products')],['KEEP'])
        self.assertEqual(self.c.execute('SELECT COUNT(*) FROM price_history').fetchone()[0],1)
    def test_normalized_enrich_updates_existing_without_duplicate(self):
        E.import_rows(self.c,[{'article':'AB-12','brand':'Brand','price':10}],'seed')
        with patch.object(E,'ensure_free_space'):
            E.import_file_bytes(self.c,'enrich.csv',b'article;brand;name\nab12;BRAND;new name\n',enrich_only=True)
        rows=self.c.execute('SELECT article,brand,name FROM products').fetchall()
        self.assertEqual([tuple(r) for r in rows],[('AB-12','Brand','new name')])
    def test_cp1251_text_after_long_ascii_prefix_is_lossless(self):
        data=('article;name\n'+'A;'+'x'*500+'\nB;Привет\n').encode('cp1251')
        self.assertEqual(E.rows_from_csv_bytes(data)[1]['name'],'Привет')
    @unittest.skipUnless(__import__('importlib').util.find_spec('openpyxl'),'openpyxl unavailable')
    def test_openpyxl_stream_reader_handles_sparse_xlsx_cells(self):
        import openpyxl
        wb=openpyxl.Workbook();ws=wb.active
        ws['A1']='Артикул';ws['C1']='Цена';ws['A2']='SKU-1';ws['C2']=12.5;ws['F3']='tail'
        data=io.BytesIO();wb.save(data);wb.close()
        rows=list(E._iter_openpyxl_rows(data.getvalue(),False))
        self.assertEqual(rows,[['Артикул',None,'Цена',None,None,None],['SKU-1',None,12.5,None,None,None],[None,None,None,None,None,'tail']])

    def test_xlsx_absolute_relationship_selects_actual_first_sheet(self):
        original=E._xlsx_workbook([{'name':'first','headers':['article'],'rows':[['FIRST']]},
                                  {'name':'second','headers':['article'],'rows':[['SECOND']]}])
        out=io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(original)) as src,zipfile.ZipFile(out,'w') as dst:
            for name in src.namelist():
                data=src.read(name)
                if name=='xl/_rels/workbook.xml.rels':
                    data=data.replace(b'Target="worksheets/sheet1.xml"',b'Target="/xl/worksheets/z-first.xml"')
                dst.writestr('xl/worksheets/z-first.xml' if name=='xl/worksheets/sheet1.xml' else name,data)
        self.assertEqual(E._xlsx_sheet_rows(out.getvalue())[1][0],'FIRST')
    def test_empty_archive_is_not_successful_import(self):
        with patch.object(E,'ensure_free_space'),self.assertRaises(ValueError):
            E.import_file_bytes(self.c,'empty.zip',self.zip([('readme.txt','none')]))
    def test_generic_parse_cp1251_late_text_and_quoted_delimiter(self):
        text='article;name\nA;'+('x'*500)+'\nB;Привет\n'
        self.assertEqual(E._raw_table('data.csv',text.encode('cp1251'))[1][-1][1],'Привет')
        headers,rows=E._raw_table('data.csv',b'article,"name;with;semicolons"\nA,hello\n')
        self.assertEqual(headers,['article','name;with;semicolons'])
        self.assertEqual(rows,[['A','hello']])
    def test_xlsx_control_characters_are_valid_xml(self):
        import xml.etree.ElementTree as ET
        blob=E._xlsx_from_rows(['bad\x00header'],[['=not-a-formula\x01 & < >']])
        with zipfile.ZipFile(io.BytesIO(blob)) as z:
            for name in z.namelist():
                if name.endswith(('.xml','.rels')):ET.fromstring(z.read(name))
            xml=z.read('xl/worksheets/sheet1.xml').decode()
        self.assertNotIn('<f>',xml)
        self.assertIn('=not-a-formula',xml)
    def test_enrich_ambiguous_identity_does_not_insert(self):
        E.import_rows(self.c,[{'article':'AB-12','brand':'B'},{'article':'AB12','brand':'B'}],'seed')
        with patch.object(E,'ensure_free_space'):
            result=E.import_file_bytes(self.c,'enrich.csv',b'article;brand;name\nab 12;b;do not guess\n',enrich_only=True)
        self.assertEqual(result['imported'],0)
        self.assertEqual(self.c.execute('SELECT COUNT(*) FROM products').fetchone()[0],2)
    def test_sqlite_typed_backup_restores_full_database_and_rejects_bad_file(self):
        E.import_rows(self.c,[{'article':'CODE-0007','brand':'B','name':'typed','price':12.5}],'seed')
        E.make_snapshot(self.c,'typed backup')
        path,stream=E.create_sqlite_backup_file(self.c)
        try:
            E.import_rows(self.c,[{'article':'DELETE-ME','brand':'B'}],'later')
            with self.assertRaisesRegex(ValueError,'UC SQLite'):
                bad=pathlib.Path(self.tmp.name)/'bad.sqlite';bad.write_bytes(b'not sqlite')
                E.restore_sqlite_backup(self.c,bad)
            E.restore_sqlite_backup(self.c,path)
            got=self.c.execute('SELECT article,name,price FROM products ORDER BY article').fetchall()
            self.assertEqual([tuple(r) for r in got],[('CODE-0007','typed',12.5)])
            self.assertEqual(self.c.execute('SELECT note FROM snapshots').fetchone()[0],'typed backup')
        finally:
            stream.close();pathlib.Path(path).unlink(missing_ok=True)

    def test_streamed_default_xlsx_file_matches_legacy_export(self):
        E.import_rows(self.c,[{'article':f'A{i}','brand':'B','name':'row '+str(i),'price':i+1,'cost':i/2} for i in range(120)],'seed')
        legacy=E.export_catalog_xlsx_bytes(self.c)
        with E.export_catalog_xlsx_file(self.c) as stream:
            streamed=stream.read()
        self.assertEqual(E.rows_from_xlsx_bytes(streamed),E.rows_from_xlsx_bytes(legacy))
        cols=[('article','SKU'),('name','Товар'),('price','Цена')]
        legacy_custom=E.export_catalog_xlsx_bytes(self.c,columns=cols)
        with E.export_catalog_xlsx_file(self.c,columns=cols) as stream:streamed_custom=stream.read()
        self.assertEqual(E.rows_from_xlsx_bytes(streamed_custom),E.rows_from_xlsx_bytes(legacy_custom))

    def test_streamed_plain_multisheet_xlsx_preserves_tabs_and_values(self):
        E.import_rows(self.c,[{'article':'A1','brand':'B','name':'first','price':11},{'article':'A2','brand':'C','name':'second','price':22}],'seed')
        cols=[('article','Артикул'),('name','Название'),('price','Цена')]
        sheets=[{'name':'Core','indices':[0,1]},{'name':'Price','indices':[0,2]}]
        meta=[{'key':'article','width':22,'format':'@'},{'key':'name','width':35,'format':'@'},{'key':'price','width':14,'format':'#,##0.00'}]
        legacy=E.export_catalog_xlsx_bytes(self.c,columns=cols,sheets=sheets,column_meta=meta,protect=True)
        with E.export_catalog_xlsx_sheets_file(self.c,None,cols,sheets,column_meta=meta,protect=True) as stream:streamed=stream.read()
        self.assertEqual(E.rows_from_xlsx_bytes(streamed),E.rows_from_xlsx_bytes(legacy))
        with zipfile.ZipFile(io.BytesIO(streamed)) as z:
            workbook=z.read('xl/workbook.xml').decode()
            self.assertIn('name="Core"',workbook);self.assertIn('name="Price"',workbook)
            second=z.read('xl/worksheets/sheet2.xml').decode()
            self.assertIn('A1',second);self.assertIn('11',second)
            self.assertIn('customWidth="1"',second);self.assertIn('<sheetProtection',z.read('xl/worksheets/sheet1.xml').decode())
            self.assertIn('#,##0.00',z.read('xl/styles.xml').decode())
            import xml.etree.ElementTree as ET
            for name in z.namelist():
                if name.endswith(('.xml','.rels')):ET.fromstring(z.read(name))

    def test_streamed_csv_file_matches_bytes_and_honors_key_filter(self):
        import tempfile
        E.import_rows(self.c,[{'article':f'A{i}','brand':'B','name':'Привет ₽','price':12.5} for i in range(6)],'seed')
        cols=[('article','Артикул'),('name','Название'),('price','Цена')]
        expected=E.export_catalog_csv_bytes(self.c,columns=cols,keys=[('A4','B'),('A1','B')])
        with tempfile.TemporaryFile() as f:
            E.export_catalog_csv_to_file(self.c,f,columns=cols,keys=[('A4','B'),('A1','B')])
            f.seek(0);self.assertEqual(f.read(),expected)

    def test_empty_selection_exports_only_headers(self):
        import csv
        E.import_rows(self.c,[{'article':'A','brand':'B','price':1}],'seed')
        cols=[('article','article'),('brand','brand')]
        csv_data=E.export_catalog_csv_bytes(self.c,columns=cols,keys=[])
        self.assertEqual(list(csv.reader(io.StringIO(csv_data.decode('utf-8-sig')),delimiter=';')),[['article','brand']])
        self.assertEqual(E.rows_from_xlsx_bytes(E.export_catalog_xlsx_bytes(self.c,columns=cols,keys=[])),[])
    def test_csv_and_xlsx_roundtrip_text_codes_and_newlines(self):
        E.import_rows(self.c,[{'article':'00042','brand':'B','name':'a;"quote"\nПривет','price':12.5}],'seed')
        cols=[('article','Артикул'),('brand','Бренд'),('name','Название'),('price','Цена')]
        for delim in [';',',','\t','|']:
            out=E.rows_from_csv_bytes(E.export_catalog_csv_bytes(self.c,columns=cols,delimiter=delim))
            self.assertEqual(out[0]['article'],'00042')
            self.assertEqual(out[0]['name'],'a;"quote"\nПривет')
        out=E.rows_from_xlsx_bytes(E.export_catalog_xlsx_bytes(self.c,columns=cols))
        self.assertEqual(out[0]['article'],'00042');self.assertEqual(out[0]['price'],12.5)

    def test_reimport_kit_client_safety(self):
        import subprocess
        subprocess.check_call(['node',str(pathlib.Path(__file__).resolve().parents[2]/'tests/import-export-audit-client.js')])

    def test_stdlib_excel_fallback_preserves_dates_codes_and_rejects_uncached_formula(self):
        base=E._xlsx_workbook([{'name':'S','headers':['article','brand','date','code'],'rows':[['A','B',46357,42]]}])
        out=io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(base)) as src,zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as dst:
            for name in src.namelist():
                data=src.read(name)
                if name=='xl/styles.xml':
                    x=data.decode().replace('<fills count=', '<numFmts count="2"><numFmt numFmtId="164" formatCode="000000"/><numFmt numFmtId="165" formatCode="yyyy-mm-dd"/></numFmts><fills count=')
                    x=x.replace('</cellXfs>', '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" applyNumberFormat="1"/></cellXfs>')
                    data=x.encode()
                if name=='xl/worksheets/sheet1.xml':
                    data=data.replace(b'<c r="C2">',b'<c r="C2" s="2">').replace(b'<c r="D2">',b'<c r="D2" s="3">')
                dst.writestr(name,data)
        got=E._xlsx_sheet_rows(out.getvalue())[1]
        self.assertEqual(got[2],'2026-12-01T00:00:00');self.assertEqual(got[3],'000042')
        disk=pathlib.Path(self.tmp.name)/'typed.xlsx';disk.write_bytes(out.getvalue())
        self.assertEqual(list(E._xlsx_sheet_rows_path(disk))[1],got)
        bad=io.BytesIO()
        with zipfile.ZipFile(io.BytesIO(base)) as src,zipfile.ZipFile(bad,'w',zipfile.ZIP_DEFLATED) as dst:
            for name in src.namelist():
                data=src.read(name)
                if name=='xl/worksheets/sheet1.xml':data=data.replace(b'<c r="D2"><v>42</v></c>',b'<c r="D2"><f>1+1</f></c>')
                dst.writestr(name,data)
        with self.assertRaisesRegex(ValueError,'Формула без сохранённого результата'):
            E._xlsx_sheet_rows(bad.getvalue())

    def test_excel_dates_zero_format_and_formula_without_cached_value_contract(self):
        try:import openpyxl
        except ImportError:self.skipTest('openpyxl unavailable')
        import datetime
        wb=openpyxl.Workbook();ws=wb.active
        ws.append(['article','brand','date','code']);ws.append(['A','B',datetime.date(2026,12,1),42])
        ws['D2'].number_format='000000'
        out=io.BytesIO();wb.save(out)
        rows=list(E.iter_raw_file_rows('sample.xlsx',out.getvalue()))
        self.assertEqual(rows[1][2],'2026-12-01T00:00:00')
        self.assertEqual(rows[1][3],'000042')
        wb=openpyxl.Workbook();ws=wb.active;ws.append(['article','brand']);ws.append(['A','=1+1'])
        out=io.BytesIO();wb.save(out)
        with self.assertRaisesRegex(ValueError,'Формула без сохранённого результата'):
            list(E.iter_raw_file_rows('formula.xlsx',out.getvalue()))

    def test_json_http_body_rejects_malformed_length_and_payload(self):
        import io
        from email.message import Message
        def handler(length,payload):
            h=object.__new__(E.Handler);h.headers=Message();h.headers['Content-Length']=length;h.rfile=io.BytesIO(payload);return h
        for malformed in ('n/a','+1',' 1','1 ','-1','1.0'):
            with self.subTest(length=malformed):
                with self.assertRaisesRegex(E.RequestBodyError,'Content-Length') as e:handler(malformed,b'')._body()
                self.assertEqual(e.exception.status,400)
        duplicate=handler('1',b'{}');duplicate.headers['Content-Length']='2'
        with self.assertRaisesRegex(E.RequestBodyError,'Content-Length') as e:duplicate._body()
        self.assertEqual(e.exception.status,400)
        with self.assertRaisesRegex(E.RequestBodyError,'JSON') as e:handler('1',b'{')._body()
        self.assertEqual(e.exception.status,400)
        with self.assertRaisesRegex(E.RequestBodyError,'объект') as e:handler('2',b'[]')._body()
        self.assertEqual(e.exception.status,400)

    def test_generic_duplicate_headers_fail_before_session_is_written(self):
        with self.assertRaisesRegex(ValueError,'Повторяющиеся заголовки'):
            E.parse_file_bytes(self.c,'a.csv',b'article;name;name\nA;first;second\n')
        self.assertEqual(self.c.execute('SELECT COUNT(*) FROM parse_sessions').fetchone()[0],0)

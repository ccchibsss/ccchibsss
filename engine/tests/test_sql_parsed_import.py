import json
import pathlib
import sqlite3
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import uc_engine as E


class SqlParsedEnrichmentImport(unittest.TestCase):
    def test_explicit_measure_units_normalize_to_catalog_units(self):
        self.assertEqual(E._sql_import_number('410 г','weight'),0.41)
        self.assertEqual(E._sql_import_number('12 мм','length'),1.2)
        self.assertEqual(E._sql_import_number('2 м','height'),200)
        self.assertEqual(E._sql_import_number('1 200 мл','volume'),1.2)

    def test_updates_existing_keys_copy_on_write_without_browser_catalog(self):
        c=sqlite3.connect(':memory:');c.row_factory=sqlite3.Row
        try:
            E._app_catalog_state(c,'begin',{'base':'','total':2,'metadata':{}})
            token=c.execute('SELECT token FROM app_catalog_upload').fetchone()[0]
            E._app_catalog_state(c,'chunk',{'token':token,'part':0,'chunk':{'rows':[{'article':'A-1','brand':'B','price':10,'cost':5},{'article':'A-2','brand':'B','price':20,'cost':8}]}})
            E._app_catalog_state(c,'commit',{'token':token})
            c.executescript('CREATE TABLE donors(article TEXT NOT NULL,brand TEXT DEFAULT "",source TEXT DEFAULT "",name TEXT DEFAULT "",category TEXT DEFAULT "",tnved TEXT DEFAULT "",applicability TEXT DEFAULT "",warranty TEXT DEFAULT "",country TEXT DEFAULT "",weight REAL DEFAULT 0,length REAL DEFAULT 0,width REAL DEFAULT 0,height REAL DEFAULT 0,oe_numbers TEXT DEFAULT "",barcode TEXT DEFAULT "",image_url TEXT DEFAULT "",multiplicity REAL DEFAULT 0,PRIMARY KEY(article,brand,source)); CREATE TABLE parse_sessions(id TEXT PRIMARY KEY,filename TEXT,headers TEXT,total INTEGER,created TEXT); CREATE TABLE parse_rows(session TEXT,idx INTEGER,data TEXT,PRIMARY KEY(session,idx));')
            c.execute("INSERT INTO parse_sessions(id,filename,headers,total,created) VALUES('p','extra.csv','[\"Артикул\",\"Бренд\",\"Цена\",\"Название\",\"Опт\",\"Вес\",\"Длина\",\"Ширина\",\"Высота\"]',2,datetime('now'))")
            c.executemany('INSERT INTO parse_rows VALUES(?,?,?)',[('p',0,json.dumps({'Артикул':'A1','Бренд':'B','Цена':'15,50','Название':'Новое','Опт':'wholesale','Вес':'410 г','Длина':'12 мм','Ширина':'10 см','Высота':'8 см'})),('p',1,json.dumps({'Артикул':'missing','Бренд':'B','Цена':'90','Название':'Нет','Опт':'x','Вес':'900 г','Длина':'12 мм','Ширина':'10 см','Высота':'8 см'}))])
            rev=c.execute('SELECT revision FROM app_catalog_head').fetchone()[0]
            result=E.app_catalog_import_parsed(c,{'parse_id':'p','revision':rev,'enrich_only':True,'mapping':[
                {'src':'Артикул','field':'article','enabled':True},{'src':'Бренд','field':'brand','enabled':True},
                {'src':'Цена','field':'price','enabled':True},{'src':'Название','field':'name','enabled':True},
                {'src':'Опт','field':'','target':'Supplier note','type':'text','enabled':True},{'src':'Вес','field':'weight','enabled':True},{'src':'Длина','field':'length','enabled':True},{'src':'Ширина','field':'width','enabled':True},{'src':'Высота','field':'height','enabled':True}]})
            self.assertEqual((result['updated'],result['skipped']),(1,1))
            page=E._app_catalog_state(c,'read',{'part':0})['chunk']['rows']
            self.assertEqual((page[0]['price'],page[0]['name'],page[0]['custom']['Supplier note'],page[0]['weight']),(15.5,'Новое','wholesale',0.41))
            self.assertEqual((page[0]['length'],page[0]['width'],page[0]['height']),(1.2,10,8))
            self.assertEqual(page[0]['_dimensionAutoEvidence']['row'],1)
            self.assertEqual(page[0]['_dimensionAutoEvidence']['identity'],'A1|B')
            self.assertEqual(page[0]['_sources']['Прайс-лист']['file'],'extra.csv')
            meta=E.app_catalog_state(c,'read',{'part':0})['metadata'];custom=E.decode_special(meta['rows'],meta['special_values'])['custom']
            self.assertIn('Supplier note',[x['key'] for x in custom])
            self.assertEqual(page[1]['price'],20)
            donor=c.execute("SELECT name,weight,oe_numbers FROM donors WHERE article='A-1' AND source='extra.csv'").fetchone()
            self.assertEqual(tuple(donor),('Новое',0.41,''))
            current=c.execute('SELECT revision FROM app_catalog_head').fetchone()[0]
            E.app_catalog_import_parsed(c,{'parse_id':'p','revision':current,'enrich_only':True,'filename':'partial.csv','mapping':[{'src':'Артикул','field':'article','enabled':True},{'src':'Бренд','field':'brand','enabled':True},{'src':'Вес','field':'weight','enabled':True},{'src':'Длина','field':'length','enabled':True}]})
            compatible=E._app_catalog_state(c,'read',{'part':0})['chunk']['rows'][0]
            self.assertIn('_dimensionAutoEvidence',compatible)
            c.execute('INSERT INTO parse_sessions VALUES(?,?,?,?,?)',('bad','bad.csv',json.dumps(['Артикул','Бренд','Длина']),1,'now'))
            c.execute('INSERT INTO parse_rows VALUES(?,?,?)',('bad',0,json.dumps({'Артикул':'A1','Бренд':'B','Длина':'99 см'})))
            current=c.execute('SELECT revision FROM app_catalog_head').fetchone()[0]
            E.app_catalog_import_parsed(c,{'parse_id':'bad','revision':current,'enrich_only':True,'filename':'bad.csv','mapping':[{'src':'Артикул','field':'article','enabled':True},{'src':'Бренд','field':'brand','enabled':True},{'src':'Длина','field':'length','enabled':True}]})
            conflicted=E._app_catalog_state(c,'read',{'part':0})['chunk']['rows'][0]
            self.assertNotIn('_dimensionAutoEvidence',conflicted);self.assertEqual(conflicted['_dimensionAutoConflict']['file'],'bad.csv')
            current=c.execute('SELECT revision FROM app_catalog_head').fetchone()[0]
            result_new=E.app_catalog_import_parsed(c,{'parse_id':'p','revision':current,'enrich_only':True,'mode':'newonly','filename':'new.csv','mapping':[{'src':'Артикул','field':'article','enabled':True},{'src':'Бренд','field':'brand','enabled':True},{'src':'Цена','field':'price','enabled':True}]})
            self.assertEqual(result_new['updated'],0)
            self.assertIsNone(c.execute("SELECT 1 FROM donors WHERE source='new.csv'").fetchone())
            self.assertEqual(E._app_catalog_state(c,'read',{'part':0})['chunk']['rows'][0]['price'],15.5)
            current=c.execute('SELECT revision FROM app_catalog_head').fetchone()[0]
            result_add=E.app_catalog_import_parsed(c,{'parse_id':'p','revision':current,'enrich_only':False,'mode':'upsert','mapping':[{'src':'Артикул','field':'article','enabled':True},{'src':'Бренд','field':'brand','enabled':True},{'src':'Цена','field':'price','enabled':True}]})
            self.assertEqual((result_add['added'],result_add['total']),(1,3))
            current=c.execute('SELECT revision FROM app_catalog_head').fetchone()[0]
            result_replace=E.app_catalog_import_parsed(c,{'parse_id':'p','revision':current,'enrich_only':True,'mode':'replace','keep_visibility':False,'mapping':[{'src':'Артикул','field':'article','enabled':True},{'src':'Бренд','field':'brand','enabled':True}]})
            page=E._app_catalog_state(c,'read',{'part':0})['chunk']['rows']
            self.assertFalse(page[1]['visible']);self.assertEqual(page[1]['visibleReason'],'price_sku_missing')
            with self.assertRaises(ValueError):E.app_catalog_import_parsed(c,{'parse_id':'p','revision':rev,'enrich_only':True,'mapping':[{'src':'Артикул','field':'article','enabled':True},{'src':'Бренд','field':'custom','enabled':True}]})
            current=c.execute('SELECT revision FROM app_catalog_head').fetchone()[0]
            self.assertEqual(current,result_replace['revision'])
            with self.assertRaises(ValueError):E.app_catalog_import_parsed(c,{'parse_id':'p','revision':'stale','enrich_only':True,'mapping':[{'src':'Артикул','field':'article','enabled':True}]})
        finally:c.close()


if __name__=='__main__':unittest.main()

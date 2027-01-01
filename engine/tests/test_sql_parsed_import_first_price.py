import json
import pathlib
import sqlite3
import sys
import unittest

sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import uc_engine as E

class SqlParsedFirstPrice(unittest.TestCase):
    def test_empty_catalog_first_price_is_streamed_into_revision(self):
        c=sqlite3.connect(':memory:');c.row_factory=sqlite3.Row
        try:
            c.executescript('CREATE TABLE parse_sessions(id TEXT PRIMARY KEY,filename TEXT,headers TEXT,total INTEGER,created TEXT);CREATE TABLE parse_rows(session TEXT,idx INTEGER,data TEXT,PRIMARY KEY(session,idx));')
            c.execute("INSERT INTO parse_sessions VALUES('p','price.csv','[\"Артикул\",\"Бренд\",\"Цена\",\"Себестоимость\",\"Остаток\"]',2,'now')")
            c.executemany('INSERT INTO parse_rows VALUES(?,?,?)',[('p',0,json.dumps({'Артикул':'A-1','Бренд':'B','Цена':'10,50','Себестоимость':'8','Остаток':'3'})),('p',1,json.dumps({'Артикул':'A-2','Бренд':'B','Цена':'20','Себестоимость':'12','Остаток':'0'}))])
            result=E.app_catalog_import_parsed(c,{'parse_id':'p','revision':'','enrich_only':False,'filename':'price.csv','mapping':[
                {'src':'Артикул','field':'article','enabled':True},{'src':'Бренд','field':'brand','enabled':True},
                {'src':'Цена','field':'price','enabled':True},{'src':'Себестоимость','field':'cost','enabled':True},
                {'src':'Остаток','field':'stock','enabled':True},{'src':'Артикул','field':'','target':'Supplier class','type':'text','def':'standard','virtual':True,'enabled':True}]})
            self.assertEqual((result['added'],result['total']),(2,2))
            rows=E._app_catalog_state(c,'read',{'part':0})['chunk']['rows']
            self.assertEqual([(r['article'],r['price'],r['cost'],r['stock'],r['visible'],r['custom']['Supplier class']) for r in rows],[('A-1',10.5,8.0,3.0,True,'standard'),('A-2',20.0,12.0,0.0,False,'standard')])
            repeated=E.app_catalog_import_parsed(c,{'parse_id':'p','revision':result['revision'],'enrich_only':False,'mapping':[{'src':'Артикул','field':'article','enabled':True}]})
            self.assertEqual((repeated['added'],repeated['updated']),(0,2))
        finally:c.close()

if __name__=='__main__':unittest.main()

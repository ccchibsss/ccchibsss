import json
import pathlib
import sqlite3
import sys
import unittest
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import uc_engine as E

class SqlParsedOeImport(unittest.TestCase):
 def test_unique_oe_updates_existing_identity_without_overwriting_article(self):
  c=sqlite3.connect(':memory:');c.row_factory=sqlite3.Row
  try:
   E._app_catalog_state(c,'begin',{'base':'','total':1,'metadata':{}});token=c.execute('SELECT token FROM app_catalog_upload').fetchone()[0]
   E._app_catalog_state(c,'chunk',{'token':token,'part':0,'chunk':{'rows':[{'article':'KEEP-1','brand':'BR','oe_numbers':'OE-123','name':'old'}]}});E._app_catalog_state(c,'commit',{'token':token})
   c.executescript('CREATE TABLE donors(article TEXT NOT NULL,brand TEXT DEFAULT "",source TEXT DEFAULT "",name TEXT DEFAULT "",category TEXT DEFAULT "",tnved TEXT DEFAULT "",applicability TEXT DEFAULT "",warranty TEXT DEFAULT "",country TEXT DEFAULT "",weight REAL DEFAULT 0,length REAL DEFAULT 0,width REAL DEFAULT 0,height REAL DEFAULT 0,oe_numbers TEXT DEFAULT "",barcode TEXT DEFAULT "",image_url TEXT DEFAULT "",multiplicity REAL DEFAULT 0,PRIMARY KEY(article,brand,source));CREATE TABLE parse_sessions(id TEXT PRIMARY KEY,filename TEXT,headers TEXT,total INTEGER,created TEXT);CREATE TABLE parse_rows(session TEXT,idx INTEGER,data TEXT,PRIMARY KEY(session,idx));')
   c.execute("INSERT INTO parse_sessions VALUES('p','oe.csv','[\"Артикул\",\"OE\",\"Название\"]',1,'now')")
   c.execute('INSERT INTO parse_rows VALUES(?,?,?)',('p',0,json.dumps({'Артикул':'NEW-PART','OE':'OE-123; OE-456','Название':'updated'})))
   rev=c.execute('SELECT revision FROM app_catalog_head').fetchone()[0]
   result=E.app_catalog_import_parsed(c,{'parse_id':'p','revision':rev,'enrich_only':True,'allow_oe':True,'mapping':[{'src':'Артикул','field':'article','enabled':True},{'src':'OE','field':'oe_numbers','enabled':True},{'src':'Название','field':'name','enabled':True}]})
   self.assertEqual((result['updated'],result['skipped']),(1,0))
   row=E._app_catalog_state(c,'read',{'part':0})['chunk']['rows'][0]
   self.assertEqual((row['article'],row['brand'],row['name']),('KEEP-1','BR','updated'))
   self.assertEqual(set(E._oe_codes(row['oe_numbers'])),{'OE123','OE456'})
   self.assertEqual(row['analog_list'],'NEW-PART')
   self.assertEqual(row['_dimensionAutoOeEvidence']['identity'],'KEEP1|BR')
   self.assertIn('OE456',[e['code'] for e in row['_dimensionAutoOeEvidence']['entries']])
  finally:c.close()
if __name__=='__main__':unittest.main()

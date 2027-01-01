import pathlib,sys,unittest,sqlite3
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[1]))
import uc_engine as E

class SqlExportStageTests(unittest.TestCase):
 def test_stage_chunks_then_finalize_in_order(self):
  c=sqlite3.connect(':memory:');c.row_factory=sqlite3.Row
  try:
   c.execute('CREATE TABLE products(article TEXT,brand TEXT,PRIMARY KEY(article,brand))')
   c.executemany('INSERT INTO products VALUES(?,?)',[('A',''),('B','')])
   cfg={'columns':[['x','X']], 'column_meta':None,'formula_options':None,'sheets':None}
   start=E.app_export_stage(c,{'action':'begin','config':cfg});token=start['token']
   cells=[{'article':'A','brand':'','values':['alpha']},{'article':'B','brand':'','values':['beta']}]
   E.app_export_stage(c,{'action':'chunk','token':token,'offset':0,'cells':cells})
   done=E.app_export_stage(c,{'action':'finalize','token':token})
   self.assertEqual(done['loaded'],2)
   rows=[__import__('json').loads(r[0]) for r in c.execute('SELECT data FROM export_cells ORDER BY article')]
   self.assertEqual([r['x'] for r in rows],['alpha','beta'])
   E.app_export_stage(c,{'action':'cancel','token':token})
   self.assertIsNone(c.execute('SELECT 1 FROM app_export_stage WHERE token=?',(token,)).fetchone())
  finally:c.close()

 def test_stage_rejects_unregistered_sku_atomically(self):
  c=sqlite3.connect(':memory:');c.row_factory=sqlite3.Row
  try:
   c.execute('CREATE TABLE products(article TEXT,brand TEXT,PRIMARY KEY(article,brand))')
   start=E.app_export_stage(c,{'action':'begin','config':{'columns':[['x','X']]}})
   with self.assertRaises(ValueError):E.app_export_stage(c,{'action':'chunk','token':start['token'],'offset':0,'cells':[{'article':'missing','brand':'','values':['x']}]})
   self.assertEqual(c.execute('SELECT count(*) FROM app_export_stage_rows').fetchone()[0],0)
  finally:c.close()
if __name__=='__main__':unittest.main()

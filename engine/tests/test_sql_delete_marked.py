import pathlib
import sqlite3
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import uc_engine as E


class SqlDeleteMarked(unittest.TestCase):
    def test_count_confirm_atomic_and_bounded_rebuild_semantics(self):
        conn=sqlite3.connect(':memory:');conn.row_factory=sqlite3.Row
        try:
            E.app_catalog_state(conn,'begin',{'base':'','total':3,'metadata':{}})
            token=conn.execute('SELECT token FROM app_catalog_upload').fetchone()[0]
            E.app_catalog_state(conn,'chunk',{'token':token,'part':0,'chunk':{'rows':[
                {'article':'A','brand':'B'},{'article':'B','brand':'B','deletePending':True},{'article':'C','brand':'B'}]}})
            E.app_catalog_state(conn,'commit',{'token':token})
            rev=conn.execute('SELECT revision FROM app_catalog_head').fetchone()[0]
            self.assertEqual(E.app_catalog_delete_marked(conn,{'revision':rev}),{'marked':1,'revision':rev,'total':3})
            with self.assertRaises(ValueError):E.app_catalog_delete_marked(conn,{'revision':rev,'confirm':True,'expected':2})
            result=E.app_catalog_delete_marked(conn,{'revision':rev,'confirm':True,'expected':1})
            self.assertEqual((result['deleted'],result['total']),(1,2))
            page=E.app_catalog_state(conn,'read',{'part':0})
            self.assertEqual([r['article'] for r in page['chunk']['rows']],['A','C'])
            self.assertEqual(page['revision'],result['revision'])
        finally:conn.close()


if __name__=='__main__':unittest.main()

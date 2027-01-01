# -*- coding: utf-8 -*-
import csv, io, os, sys, unittest, collections
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
import uc_engine as E

class TestCalc(unittest.TestCase):
    ST = {'commission_pct': 14, 'transfer_pct': 1.5, 'last_mile': 25, 'handover': 10,
          'pack': 18, 'transit': 30, 'returns_per_unit': 2.17,
          'tax_regime': 'usn_income_6', 'tax_pct': 6}
    def test_golden_12(self):
        path = os.path.join(os.path.dirname(__file__), '..', '..',
                            'UC_unit_economics_OZON_2026-11-06_filtered.csv')
        with open(path, encoding='utf-8-sig') as source:
            rows = list(csv.reader(source, delimiter=';'))
        ix = {h: i for i, h in enumerate(rows[0])}
        for r in rows[1:]:
            got = E.calc_row({'article': r[0], 'price': E.num(r[ix['Цена, ₽/ед.']]),
                              'cost': E.num(r[ix['Себестоимость, ₽']]), 'sales': 10}, self.ST)
            self.assertAlmostEqual(got['total'], E.num(r[ix['Все затраты на 1 ед., ₽']]), delta=0.011, msg=r[0])
            self.assertAlmostEqual(got['profit'], E.num(r[ix['ЧП на 1 ед., ₽']]), delta=0.011, msg=r[0])
            self.assertAlmostEqual(got['margin'], E.num(r[ix['Маржа, %']]), delta=0.011, msg=r[0])
    def test_taxes(self):
        self.assertEqual(E.calc_tax(100000, 40000, 'usn_income_6'), 6000.0)
        self.assertEqual(E.calc_tax(100000, 40000, 'usn_income_vat_5'), 10476.19)
        self.assertEqual(E.calc_tax(1220, 610, 'osno_20', 6, 100), 235.0)
        self.assertEqual(E.calc_tax(1000, 400, 'custom_profit', 15), 90.0)
    def test_wb(self):
        self.assertEqual(E.wb_base_logistics(0.5), 29.0)
        self.assertEqual(E.wb_base_logistics(2), 60.0)
        self.assertAlmostEqual(E.wb_storage_month(1), 4.5)
        self.assertAlmostEqual(E.wb_storage_month(3), 8.7)
    def test_zero_sales_no_break_even(self):
        got = E.calc_row({'article': 'Z', 'price': 1000, 'cost': 500, 'sales': 0}, self.ST)
        self.assertEqual(got['break_even'], 0)

class TestData(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
    def test_csv_import_and_search(self):
        csv_text = 'Артикул;Бренд;Цена;Себестоимость\nA100;BOSCH;1000;600\n'
        rows = E.rows_from_csv_bytes(csv_text.encode('utf-8'))
        self.assertEqual(E.import_rows(self.conn, rows, 'test'), 1)
        # повторный импорт не плодит дубли (upsert по article+brand)
        E.import_rows(self.conn, rows, 'test')
        self.assertEqual(self.conn.execute('SELECT COUNT(*) FROM products').fetchone()[0], 1)
        found = self.conn.execute("SELECT rowid FROM products_fts WHERE products_fts MATCH 'A100'").fetchall()
        self.assertEqual(len(found), 1)
    def test_outbox_idempotent_dry_run(self):
        items = [{'article': 'A100', 'price': 1200, 'idempotency': 'x1'}]
        self.assertEqual(E.enqueue(self.conn, 'prices', 'OZON', items), 1)
        self.assertEqual(E.enqueue(self.conn, 'prices', 'OZON', items), 0)  # дубль отсечён
        res = E.process_outbox()
        self.assertEqual(res['sent'], 1)
        self.assertTrue(res['dry_run'])  # по умолчанию ничего реально не отправляется
    def test_zip_and_folder(self):
        buf = io.BytesIO()
        import zipfile
        with zipfile.ZipFile(buf, 'w') as z:
            z.writestr('price.csv', 'Артикул;Цена\nB200;500\n')
        files = E.files_from_zip(buf.getvalue())
        self.assertEqual(files[0][0], 'price.csv')
        rows = E.rows_from_csv_bytes(files[0][1])
        self.assertEqual(rows[0]['article'], 'B200')

if __name__ == '__main__':
    unittest.main(verbosity=1)

class TestAppServing(unittest.TestCase):
    def test_token_injected_into_app(self):
        html = E.render_app_html()
        if html is None:
            self.skipTest('index.html не найден')
        self.assertIn(b'__UC_PY_TOKEN__', html)
        self.assertIn(b'</head>', html)


class TestRecalc(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
    def test_recalc_catalog(self):
        st = {'commission_pct': 14, 'transfer_pct': 1.5, 'last_mile': 25, 'handover': 10,
              'pack': 18, 'transit': 30, 'returns_per_unit': 2.17,
              'tax_regime': 'usn_income_6', 'tax_pct': 6}
        E.import_rows(self.conn, [
            {'article': 'DEMO-CLT-001', 'brand': 'X', 'price': 18700, 'cost': 11200, 'sales': 10},
            {'article': 'DEMO-FLT-001', 'brand': 'X', 'price': 890, 'cost': 410, 'sales': 10}], 'test')
        res = E.recalc_catalog(self.conn, st)
        self.assertEqual(res['recalculated'], 2)
        row = self.conn.execute("SELECT profit, break_even FROM eco_results WHERE article='DEMO-CLT-001'").fetchone()
        self.assertAlmostEqual(row[0], 3394.33, delta=0.011)
        self.assertEqual(row[1], 14377)

class TestParallelRecalc(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
        self.st = {'commission_pct': 14, 'transfer_pct': 1.5, 'last_mile': 25, 'handover': 10,
                   'pack': 18, 'transit': 30, 'returns_per_unit': 2.17,
                   'tax_regime': 'usn_income_6', 'tax_pct': 6}
    def test_parallel_matches_sequential(self):
        rows = [{'article': f'A{i}', 'brand': 'B', 'price': 500 + (i % 5000),
                 'cost': 300 + (i % 3000), 'sales': i % 20} for i in range(2100)]
        E.import_rows(self.conn, rows, 'test')
        res = E.recalc_catalog(self.conn, self.st)
        self.assertEqual(res['recalculated'], 2100)
        # каждый результат параллельного пересчёта равен последовательному calc_row
        got = {(r[0], r[1]): r[2] for r in self.conn.execute('SELECT article,brand,profit FROM eco_results')}
        for row in rows[:50] + rows[-50:]:
            self.assertAlmostEqual(got[(row['article'], 'B')], E.calc_row(row, self.st)['profit'], delta=0.001)
    def test_no_parallel_env_fallback(self):
        import os
        os.environ['UC_ENGINE_NO_PARALLEL'] = '1'
        try:
            out, par = E._calc_all([{'article': 'X', 'price': 1000, 'cost': 500, 'sales': 1}] * 3, self.st)
            self.assertFalse(par)
            self.assertEqual(len(out), 3)
        finally:
            del os.environ['UC_ENGINE_NO_PARALLEL']

class TestDashboard(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
    def test_dashboard_report(self):
        E.import_rows(self.conn, [
            {'article': 'F100', 'brand': 'BOSCH', 'price': 700, 'cost': 900, 'stock': 2, 'oe_numbers': 'OE1'},
            {'article': 'F200', 'brand': 'MANN', 'price': 800, 'cost': 400, 'stock': 3}], 'test')
        d = E.dashboard_report(self.conn)
        self.assertEqual(d['products'], 2)
        self.assertEqual(d['stock_value'], 3800)
        self.assertEqual(d['anomalies']['below_cost'], 1)   # F100: себестоимость выше цены
        self.assertEqual(d['anomalies']['no_oe'], 1)        # F200 без OE

class TestExport(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
        E.import_rows(self.conn, [
            {'article': 'F100', 'brand': 'BOSCH', 'name': 'Фильтр & Co', 'price': 700, 'cost': 400, 'stock': 2}], 'test')
    def test_export_csv(self):
        data = E.export_catalog_csv_bytes(self.conn)
        self.assertTrue(data.startswith(b'\xef\xbb\xbf'))  # BOM для Excel
        text = data.decode('utf-8-sig')
        self.assertIn('Артикул;Бренд', text)
        self.assertIn('F100;BOSCH;Фильтр & Co;700', text)
        self.assertIn('F100;BOSCH', E.export_catalog_csv_bytes(self.conn, 'cp1251').decode('cp1251'))
    def test_export_xlsx_stdlib(self):
        import io as _io, zipfile
        data = E.export_catalog_xlsx_bytes(self.conn)
        z = zipfile.ZipFile(_io.BytesIO(data))  # валидный zip-контейнер XLSX
        self.assertIn('xl/worksheets/sheet1.xml', z.namelist())
        sheet = z.read('xl/worksheets/sheet1.xml').decode('utf-8')
        self.assertIn('F100', sheet)
        self.assertIn('Фильтр &amp; Co', sheet)  # XML-экранирование
        self.assertIn('<v>700.0</v>', sheet)       # числа — числами, не строками

class TestEnrichFull(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
    def _prod(self, art):
        return self.conn.execute('SELECT name,category,tnved,applicability,length,weight FROM products WHERE article=?', (art,)).fetchone()
    def test_artbrand_donor_fills_and_conflict_skips(self):
        E.import_rows(self.conn, [{'article': 'F100', 'brand': 'BOSCH', 'price': 700, 'cost': 400, 'oe_numbers': 'OE1'}], 'test')
        E.import_donors(self.conn, [
            {'article': 'F100', 'brand': 'BOSCH', 'name': 'Фильтр масляный', 'category': 'Фильтры',
             'tnved': '8421230000', 'weight': 0.3, 'length': 10, 'width': 6, 'height': 6}], 'catalogV')
        E.import_donors(self.conn, [
            {'article': 'F100', 'brand': 'BOSCH', 'category': 'Двигатель'}], 'other')  # конфликт категории
        res = E.enrich_full(self.conn)
        row = self._prod('F100')
        self.assertEqual(row[0], 'Фильтр масляный')   # название от пары
        self.assertEqual(row[1], '')                   # категория: конфликт доноров — не берём
        self.assertEqual(row[2], '8421230000')         # ТН ВЭД от пары (конфликта нет)
        self.assertEqual(row[4], 10)                   # габариты цельным комплектом пары
        self.assertEqual(row[5], 0.3)
        self.assertEqual(res['conflicts']['category'], 1)
    def test_hvc_import_scope_targets_source_sku_without_related_scope(self):
        E.import_rows(self.conn,[
            {'article':'P1','brand':'B','price':100,'cost':50,'oe_numbers':'OE1'},
            {'article':'P2','brand':'B','price':100,'cost':50,'oe_numbers':'OE1'}], 'test')
        E.import_donors(self.conn,[{'article':'P1','brand':'B','name':'Updated P1','oe_numbers':'OE1'}],'feed.csv')
        E.import_donors(self.conn,[{'article':'P2','brand':'B','name':'Unrelated P2','oe_numbers':'OE1'}],'old.csv')
        E.enrich_full(self.conn,target_source='feed.csv')
        self.assertEqual(self._prod('P1')[0],'Updated P1')
        self.assertEqual(self._prod('P2')[0],'')
    def test_hvc_related_enrichment_matches_bounded_level_two_oe_graph(self):
        E.import_rows(self.conn,[
            {'article':'A','brand':'X','price':10,'cost':5,'oe_numbers':'OE1'},
            {'article':'B','brand':'Y','price':10,'cost':5,'oe_numbers':'OE1; OE2'},
            {'article':'C','brand':'Z','price':10,'cost':5,'oe_numbers':'OE2'}], 'test')
        E.import_donors(self.conn,[{'article':'C','brand':'Z','name':'Level two donor','oe_numbers':'OE2'}],'hvc')
        E.enrich_full(self.conn,enrich_mode='oe',oe_depth=2)
        self.assertEqual(self._prod('A')[0],'Level two donor')
    def test_oe_category_only_in_oe_mode_and_unanimous(self):
        E.import_rows(self.conn, [
            {'article': 'F200', 'brand': 'MANN', 'price': 800, 'cost': 400, 'oe_numbers': 'OE9'},
            {'article': 'F300', 'brand': 'MAHLE', 'price': 900, 'cost': 500, 'oe_numbers': 'OE9', 'category': 'Фильтры'}], 'test')
        E.enrich_full(self.conn)  # artbrand по умолчанию: OE-категорию НЕ берём
        self.assertEqual(self._prod('F200')[1], '')
        E.import_donors(self.conn, [{'article': 'F300', 'brand': 'MAHLE',
            'oe_numbers': 'OE9', 'category': 'Фильтры'}], 'catalogV')
        E.enrich_full(self.conn, 'oe')  # категория должна поступать из реестра, не из текста продукта
        self.assertEqual(self._prod('F200')[1], 'Фильтры')
    def test_dims_smallest_and_compatible(self):
        E.import_rows(self.conn, [
            {'article': 'F1', 'brand': 'B', 'price': 100, 'cost': 50, 'oe_numbers': 'OE5', 'length': 10},
            {'article': 'F2', 'brand': 'C', 'price': 100, 'cost': 50, 'oe_numbers': 'OE5',
             'weight': 1, 'length': 10, 'width': 5, 'height': 5},
            {'article': 'F3', 'brand': 'D', 'price': 100, 'cost': 50, 'oe_numbers': 'OE5',
             'weight': 2, 'length': 20, 'width': 10, 'height': 10}], 'test')
        E.enrich_full(self.conn, 'oe')
        row = self._prod('F1')
        self.assertEqual(row[4], 10)   # длина своя не тронута (совместима с меньшим комплектом)
        self.assertEqual(row[5], 1)    # вес — из меньшего комплекта группы (F2, не F3)

class TestParseFile(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
    def test_parse_csv_and_paging(self):
        res = E.parse_file_bytes(self.conn, 'comp.csv',
            'Артикул;Цена конкурента\nA1;100\nA2;200\nA3;300\n'.encode('utf-8'))
        self.assertEqual(res['total'], 3)
        self.assertEqual(res['headers'], ['Артикул', 'Цена конкурента'])
        rows = self.conn.execute('SELECT data FROM parse_rows WHERE session=? ORDER BY idx LIMIT 2 OFFSET 2',
                                 (res['parse_id'],)).fetchall()
        import json as _j
        self.assertEqual(_j.loads(rows[0][0])['Артикул'], 'A3')  # постраничность кэша
        # каталог парсингом не тронут
        self.assertEqual(self.conn.execute('SELECT COUNT(*) FROM products').fetchone()[0], 0)
    def test_parse_cp1251_and_tab(self):
        res = E.parse_file_bytes(self.conn, 'comp.csv', 'Артикул\tЦена\nA1\t100\n'.encode('cp1251'))
        self.assertEqual(res['total'], 1)

class TestHistorySnapshots(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
        E.import_rows(self.conn, [{'article': 'F100', 'brand': 'BOSCH', 'price': 700, 'cost': 400, 'stock': 2}], 's1')
    def test_history_only_real_changes(self):
        E.import_rows(self.conn, [{'article': 'F100', 'brand': 'BOSCH', 'price': 700, 'cost': 400, 'stock': 5}], 's2')  # та же цена
        n = self.conn.execute('SELECT COUNT(*) FROM price_history').fetchone()[0]
        self.assertEqual(n, 1)  # только первичная запись, повтор без изменений не пишется
        E.import_rows(self.conn, [{'article': 'F100', 'brand': 'BOSCH', 'price': 770, 'cost': 400, 'stock': 5}], 's3')
        rep = E.price_changes(self.conn, 30)
        self.assertEqual(rep['changed_sku'], 1)
        self.assertEqual(rep['rises'], 1)
        self.assertEqual(rep['rows'][0]['delta_pct'], 10.0)
    def test_snapshot_diff(self):
        s1 = E.make_snapshot(self.conn, 'первый')['snapshot_id']
        E.import_rows(self.conn, [
            {'article': 'F100', 'brand': 'BOSCH', 'price': 800, 'cost': 400},
            {'article': 'F200', 'brand': 'MANN', 'price': 100, 'cost': 50}], 's2')
        s2 = E.make_snapshot(self.conn, 'второй')['snapshot_id']
        d = E.snapshot_diff(self.conn, s1, s2)
        self.assertEqual([r['article'] for r in d['added']], ['F200'])
        self.assertEqual(d['removed'], [])
        self.assertEqual(d['price_changed'][0]['new_price'], 800)

class TestAnalogSuggestions(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
        E.import_rows(self.conn, [
            {'article': 'ABC12345', 'brand': 'BOSCH', 'price': 100, 'cost': 50},
            {'article': 'ABC12346', 'brand': 'MANN', 'price': 100, 'cost': 50},    # опечатка в последней цифре
            {'article': 'ABC12345', 'brand': 'MAHLE', 'price': 100, 'cost': 50},   # тот же артикул, другой бренд
            {'article': 'ZZZ9999', 'brand': 'FEBI', 'price': 100, 'cost': 50},     # непохожий
            {'article': 'ABC12345', 'brand': 'FAG', 'price': 100, 'cost': 50, 'analog_list': 'X1'},  # аналоги уже есть
            {'article': 'DEF777', 'brand': 'BOSCH', 'price': 100, 'cost': 50, 'oe_numbers': 'OE1'},
            {'article': 'DEF778', 'brand': 'MANN', 'price': 100, 'cost': 50, 'oe_numbers': 'OE1'}], 'test')  # уже OE-связь
    def test_suggestions_only(self):
        res = E.analog_suggestions(self.conn)
        pairs = {(r['article'], r['brand'], r['candidate_article'], r['candidate_brand']) for r in res['suggestions']}
        self.assertIn(('ABC12345', 'BOSCH', 'ABC12346', 'MANN'), pairs)    # опечатка найдена
        self.assertIn(('ABC12345', 'BOSCH', 'ABC12345', 'MAHLE'), pairs)   # тот же артикул, бренд другой
        self.assertFalse(any(r['article'] == 'ZZZ9999' for r in res['suggestions']))   # непохожие молчат
        self.assertFalse(any(r['brand'] == 'FAG' for r in res['suggestions']))        # с аналогами не трогаем
        self.assertFalse(any(r['article'].startswith('DEF') for r in res['suggestions']))  # OE-связь исключена
        # главное: подсказки НИЧЕГО не записали
        row = self.conn.execute("SELECT analog_list FROM products WHERE article='ABC12345' AND brand='BOSCH'").fetchone()
        self.assertEqual(row[0], '')

class TestOzonExport(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
    def test_ozon_row_rules(self):
        p = {'article': 'F100', 'brand': 'BOSCH', 'name': 'Фильтр', 'price': 1000.4, 'cost': 500,
             'weight': 0.3, 'length': 6, 'width': 10, 'height': 8, 'tnved': '8421230000',
             'barcode': '4600000000001', 'image_url': 'http://x/1.jpg', 'ozon_type': 'Фильтр масляный', 'ozon_category':'Автофильтры',
             'oe_numbers': 'OE1, OE2', 'multiplicity': 2}
        r = E.ozon_row(p, 1)
        self.assertEqual(len(r), 48)
        self.assertEqual(r[3], 1000)          # цена округлена
        self.assertEqual(r[4], '')            # зачёркнутая не выдумывается
        self.assertEqual(r[12], 300)          # вес кг -> г
        self.assertEqual((r[13], r[14], r[15]), (80, 60, 100))  # Ш/В/Д мм, длина наибольшая
        self.assertEqual(r[21], 'Фильтр масляный')
        self.assertEqual(r[24], 2)            # кратность
        self.assertEqual(r[33], 'OE1; OE2')   # OEM через '; '
        self.assertEqual(r[30], 'Фильтр. Артикул детали: F100. Производитель: BOSCH.')
        self.assertEqual(r[44], '')           # ошибок нет

    def test_ozon_source_attributes_match_browser_containers(self):
        p={'article':'SRC-1','name':'Part','brand':'B','price':10,'ozon_type':'Тип',
           'custom':{'ТН ВЭД код ЕАЭС':'1234567890','Гарантийный срок':'12 месяцев'},
           'attributes':{'Страна-изготовитель':'Россия'}}
        row=E.ozon_row(p,1)
        self.assertEqual(row[11],'1234567890')
        self.assertEqual(row[40],'12 месяцев')
        self.assertEqual(row[41],'Россия')

    def test_browser_sql_ozon_row_differential(self):
        import json,subprocess,pathlib
        browser_rows=[
            {'article':'X','brand':'B','name':'N','cost':100.5,'price':120,'weight':0.0005,'length':0.05,'width':0.05,'height':0.15,
             'tnved':'1234567890','barcode':'12345678','image_url':'https://a/x.jpg','ozon_type':'Type','ozon_category':'Cat','markRequired':True,'net_weight':0.0005},
            {'article':'A-2','brand':'Марка Ё','name':'Масло','cost':200.25,'price':240,'weight':1.2,'length':12.34,'width':8.5,'height':5.1,
             'tnved':'8708309109','barcode':'4601234567890','image_url':'https://cdn/a.png','extra_photos':'https://cdn/b.png','photo_article':'PIC',
             'ozon_type':'Фильтр','ozon_category':'Авто','markRequired':False,'multiplicity':2,'net_weight':0.875,
             'oe_numbers':'OE1, OE2','cross_numbers':'X1; X2','originalArticle':'OEM-A','group_articles':'MODEL-A','package_contents':'Комплект'},
            {'article':'C3','brand':'Brand','name':'Part','cost':10.5,'price':11,'weight':0.25,'length':10,'width':20,'height':30,
             'tnved':'1234567890','barcode':'','image_url':'','ozon_type':'Товар','ozon_category':'Кат','markRequired':None,'oldPrice':15,
             'material':'Сталь','country':'Россия','warranty':'1 год','description':'Описание'},
            {'article':'','brand':'','name':'','cost':0,'price':0,'weight':0,'length':0,'width':0,'height':0,
             'tnved':'bad','barcode':'bad-code','image_url':'not-url','ozon_type':'','ozon_category':'','markRequired':None},
            {'product':{'article':'D4','brand':'B','name':'Brake pad','cost':100,'price':200,'old_price':250,
             'weight':0.8,'length':10,'width':8,'height':3,'tnved':'1234567890','barcode':'4601234567890',
             'image_url':'https://cdn/item.webp','ozon_type':'Колодки','ozon_category':'Автозапчасти','markRequired':False},
             'opts':{'priceMode':'cost','discountPct':10,'vat':'20%','fastReviews':True,'installment':'Да','vehicleType':'Грузовые автомобили'}},
            {'product':{'article':'EC-5','brand':'B','name':'Valve','cost':200,'price':300,'sales':2,'ozon_target':555.5,
             'weight':1,'length':20,'width':10,'height':5,'tnved':'1234567890','barcode':'1234567890123',
             'image_url':'https://cdn/v.jpg','ozon_type':'Valve','ozon_category':'Auto','markRequired':True},
             'opts':{'priceMode':'ozon_calc'}},
            {'product':{'article':'EC-6','brand':'B','name':'Broken calc','cost':200,'price':300,'sales':2,
             'weight':1,'length':20,'width':10,'height':5,'tnved':'1234567890','barcode':'1234567890123',
             'image_url':'https://cdn/v.jpg','ozon_type':'Valve','ozon_category':'Auto','markRequired':True},
             'opts':{'priceMode':'ozon_calc'}},
            {'product':{'article':'REF-7','brand':'B','name':'Filter','cost':50,'price':70,'weight':0.2,'length':9,'width':7,'height':4,
             'tnved':'1234567890','barcode':'12345678','image_url':'https://cdn/ref.jpg','ozon_type':'Фильтр','ozon_category':'Автофильтры',
             'ozon_type_src':'manual','ozon_description_category_id':'10','ozon_type_id':'20','markRequired':True},
             'reference':{'schema':'ozon-description-tree-v1','revision':'r1','items':[{'cat':'Автофильтры','type':'Фильтр','catId':'10','typeId':'20','path':['Автофильтры','Фильтр']}],
             'allItems':[{'cat':'Автофильтры','type':'Фильтр','catId':'10','typeId':'20','path':['Автофильтры','Фильтр'],'status':'active','vehicle':True}]},
             'opts':{'priceMode':'cost'}},
            {'product':{'article':'RATE-8','brand':'B','name':'Pulley','cost':50,'price':70,'weight':0.2,'length':9,'width':7,'height':4,
             'tnved':'1234567890','barcode':'12345678','image_url':'https://cdn/rate.jpg','ozon_type':'Пулей','ozon_category':'Авто',
             'markRequired':True,'_rateAccepted':False},'opts':{'priceMode':'cost'}},
            {'product':{'article':'KW-9','brand':'B','name':'Bearing','cost':80,'price':90,'weight':0.3,'length':10,'width':8,'height':5,
             'tnved':'1234567890','barcode':'12345678','image_url':'https://cdn/kw.jpg','ozon_type':'Подшипник','ozon_category':'Авто',
             'ozon_type_src':'keyword','ozon_type_basis':'category_dictionary','markRequired':True},'opts':{'priceMode':'cost'}},
            {'product':{'article':'STD-10','brand':'B','name':'Двигатель в сборе без навесного оборудования','cost':100,'price':100,
             'ozon_type':'Двигатель в сборе без навесного оборудования','ozon_category':'Двигатель и комплектующие','markRequired':True},'opts':{'priceMode':'cost'}},
            {'product':{'article':'REF-12','brand':'B','name':'Disabled pair','cost':80,'price':90,'weight':0.3,'length':10,'width':8,'height':5,
             'tnved':'1234567890','barcode':'12345678','image_url':'https://cdn/ref.jpg','ozon_type':'Тип','ozon_category':'Категория',
             'ozon_description_category_id':'1','ozon_type_id':'2','markRequired':True},
             'reference':{'schema':'ozon-description-tree-v1','revision':'r2','items':[{'cat':'Категория','type':'Тип','catId':'1','typeId':'2','path':['Категория','Тип']}],
             'allItems':[{'cat':'Категория','type':'Тип','catId':'1','typeId':'2','path':['Категория','Тип'],'status':'disabled','vehicle':True}]},
             'opts':{'priceMode':'cost'}},
            {'product':{'article':'STD-14','brand':'B','name':'Previously standardized','cost':100,'price':100,
             'weight':1,'length':20,'width':10,'height':5,'ozon_type':'Type','ozon_category':'Cat',
             '_stdDimsApplied':{'fields':['weight','length'],'estimated':True,'referenceId':'REF-1','source':'vendor baseline'}},
             'opts':{'priceMode':'cost'}},
            {'product':{'originalArticle':'ORIG-16','brand':'B','name':'Fallback article','cost':50,'price':60,'priceOld':80,'weight':0.2,'length':9,'width':7,'height':4,
             'tnved':'1234567890','ean':'12345678','photo':'https://cdn/orig.jpg','sku':'S16','photos':'https://cdn/extra.jpg','oe_list':'OE-A, OE-B','annotation':'Alias annotation','ozon_type':'Тип','ozon_category':'Кат','markRequired':True},
             'opts':{'priceMode':'cost'}},
            {'product':{'article':'OLD-18','brand':'B','name':'Nullish old price','cost':50,'price':60,'old_price':0,'oldPrice':80,
             'weight':0.2,'length':9,'width':7,'height':4,'tnved':'1234567890','barcode':'12345678',
             'image_url':'https://cdn/old.jpg','ozon_type':'Тип','ozon_category':'Кат','markRequired':True},'opts':{'priceMode':'cost'}},
            {'product':{'article':'DB-17','name':'Default brand row','cost':50,'price':60,'weight':0.2,'length':9,'width':7,'height':4,
             'tnved':'1234567890','barcode':'12345678','ozon_type':'Тип','ozon_category':'Кат','markRequired':True},
             'opts':{'priceMode':'cost','defaultBrand':'Default Brand'}},
            {'product':{'article':'CLS-15','brand':'B','name':'Filter','cost':80,'price':90,'weight':0.3,'length':10,'width':8,'height':5,
             'tnved':'1234567890','barcode':'12345678','image_url':'https://cdn/class.jpg','ozon_type':'Фильтр','ozon_category':'Автофильтры',
             'ozon_type_src':'keyword','ozon_type_basis':'category_dictionary','ozon_description_category_id':'10','ozon_type_id':'20','markRequired':True},
             'classifierFresh':True,'reference':{'schema':'ozon-description-tree-v1','revision':'r3',
             'items':[{'cat':'Автофильтры','type':'Фильтр','catId':'10','typeId':'20','path':['Автофильтры','Фильтр']}],
             'allItems':[{'cat':'Автофильтры','type':'Фильтр','catId':'10','typeId':'20','path':['Автофильтры','Фильтр'],'status':'active','vehicle':True}]},
             'opts':{'priceMode':'cost'}},
]
        import datetime
        verified=datetime.datetime.now(datetime.timezone.utc).isoformat()
        browser_rows.append({'product':{'article':'CALC-11','brand':'B','name':'Ready calc','cost':200,'price':300,'sales':2,'ozon_target':2090,
            'ozon_logistics':300,'ozon_commission':52,'_ozonCommissionUnverified':False,'_ozonCommissionVerifiedScheme':'FBS',
            '_ozonCommissionSignature':'[\"FBS\",52,\"Auto\",\"Valve\",300]','_ozonCommissionVerifiedAt':verified,
            'weight':1,'length':20,'width':10,'height':5,'tnved':'1234567890','barcode':'1234567890123',
            'image_url':'https://cdn/v.jpg','ozon_type':'Valve','ozon_category':'Auto','markRequired':True},
            'settings':{'activeFulfillment':'FBS','ozonLogisticsManual':300,'ozonCommissionPct':52,'ozonRateConfirmed':'1','ozonRateVerifiedScheme':'FBS','ozonRateVerifiedAt':verified},
            'opts':{'priceMode':'ozon_calc'}})
        stale=(datetime.datetime.now(datetime.timezone.utc)-datetime.timedelta(days=60)).isoformat()
        browser_rows.append({'product':{'article':'CALC-13','brand':'B','name':'Stale calc','cost':200,'price':300,'sales':2,'ozon_target':555.5,
            'weight':1,'length':20,'width':10,'height':5,'tnved':'1234567890','barcode':'1234567890123',
            'image_url':'https://cdn/v.jpg','ozon_type':'Valve','ozon_category':'Auto','markRequired':True},
            'settings':{'activeFulfillment':'FBS','ozonLogisticsManual':300,'ozonCommissionPct':14,'ozonRateConfirmed':'1','ozonRateVerifiedScheme':'FBS','ozonRateVerifiedAt':stale},
            'opts':{'priceMode':'ozon_calc'}})
        browser_rows.append({'product':{'article':'CALC-19','brand':'B','name':'Unconfirmed rate','cost':220,'price':330,'sales':3,'ozon_target':777,
            'ozon_logistics':250,'ozon_commission':18,'weight':1.2,'length':21,'width':11,'height':6,
            'tnved':'1234567890','barcode':'1234567890123','image_url':'https://cdn/v.jpg','ozon_type':'Valve','ozon_category':'Auto','markRequired':True},
            'settings':{'activeFulfillment':'FBS','ozonLogisticsManual':250,'ozonCommissionPct':18},'opts':{'priceMode':'ozon_calc'}})
        browser_rows.append({'product':{'article':'CALC-20','brand':'B','name':'Invalid return input','cost':220,'price':330,'sales':3,'no_buy_pct':100,'ozon_target':777,
            'ozon_logistics':250,'ozon_commission':18,'weight':1.2,'length':21,'width':11,'height':6,
            'tnved':'1234567890','barcode':'1234567890123','image_url':'https://cdn/v.jpg','ozon_type':'Valve','ozon_category':'Auto','markRequired':True},
            'settings':{'activeFulfillment':'FBS','ozonLogisticsManual':250,'ozonCommissionPct':18,'ozonRateConfirmed':'1','ozonRateVerifiedScheme':'FBS','ozonRateVerifiedAt':verified},'opts':{'priceMode':'ozon_calc'}})
        ref=pathlib.Path(__file__).resolve().parents[2]/'tests/ozon-row-browser-reference.js'
        proc=subprocess.run(['node',str(ref)],input=json.dumps(browser_rows,ensure_ascii=False),text=True,capture_output=True,check=True)
        browser_payload=json.loads(proc.stdout);browser=browser_payload['rows'];hints=browser_payload['hints']
        self.assertEqual(len(browser),len(browser_rows))
        by_article={str((c.get('product',c) if isinstance(c,dict) else c).get('article','')):(c,h)
                    for c,h in zip(browser_rows,hints)}
        calc_case,calc_hint=by_article['CALC-11']
        self.assertFalse(calc_hint['economics']['inputUnavailable'])
        self.assertFalse(calc_hint['economics']['tariffIncomplete'])
        self.assertTrue(calc_hint['economics']['commissionRateConfirmed'])
        self.assertAlmostEqual(float(calc_hint['economics']['tgtPrice']),float(calc_case['product']['ozon_target']),places=2)
        stale_case,stale_hint=by_article['CALC-13']
        self.assertFalse(stale_hint['accepted'])
        self.assertEqual(next(r for c,r in zip(browser_rows,browser) if (c.get('product',c)).get('article')=='CALC-13')[3],'')
        for i,(case,expected) in enumerate(zip(browser_rows,browser)):
            bp=case.get('product',case) if isinstance(case,dict) else case
            opts=case.get('opts',{'priceMode':'cost'}) if isinstance(case,dict) else {'priceMode':'cost'}
            p=dict(bp)
            if 'markRequired' in p:p['mark_required']='Да' if p['markRequired'] is True else ('Нет' if p['markRequired'] is False else '')
            p['old_price']=p.get('old_price') if p.get('old_price') is not None else p.get('oldPrice',p.get('priceOld',p.get('listPrice',0)))
            p['original_article']=p.get('originalArticle',p.get('article',''))
            p['image_url']=p.get('image_url','')
            actual=E.ozon_row_meta(p,i+1,price_mode=opts.get('priceMode','cost'),discount_pct=opts.get('discountPct',0),
                vat=opts.get('vat','Не облагается'),fast_reviews=opts.get('fastReviews') is True,
                installment=opts.get('installment',''),vehicle_type=opts.get('vehicleType','Легковые автомобили'),
                reference_snapshot=case.get('reference') if isinstance(case,dict) else None,
                reference_scope=case.get('scope','auto') if isinstance(case,dict) else 'auto',
                rate_accepted=hints[i],default_brand=opts.get('defaultBrand',''))[0]
            actual_text=[str(v) if isinstance(v,(int,float)) else v for v in actual]
            self.assertEqual(actual_text[:44],expected[:44],f'browser/SQL Ozon base mapping mismatch on fixture {i}')
            self.assertEqual(sorted(filter(None,actual_text[44].split('; '))),sorted(filter(None,expected[44].split('; '))),f'browser/SQL Ozon errors mismatch on fixture {i}')
            self.assertEqual(sorted(filter(None,actual_text[45].split('; '))),sorted(filter(None,expected[45].split('; '))),f'browser/SQL Ozon notes mismatch on fixture {i}')
            self.assertEqual(actual_text[46:],expected[46:],f'browser/SQL Ozon reference columns mismatch on fixture {i}')

    def test_ozon_rounding_matches_javascript_math_round(self):
        row=E.ozon_row_meta({'article':'ROUND','brand':'B','name':'N','price':100.5,'cost':100.5,
            'weight':0.0005,'length':0.05,'width':0.05,'height':0.15,'net_weight':0.0005},1,price_mode='cost')[0]
        self.assertEqual(row[3],101)
        self.assertEqual(row[12],1)
        self.assertEqual(sorted([row[13],row[14],row[15]],reverse=True),[2,1,1])
        self.assertEqual(row[25],0.5)

    def test_ozon_rate_review_is_recomputed_in_engine(self):
        import datetime,json
        now=datetime.datetime.now(datetime.timezone.utc).isoformat()
        p={'ozon_commission':14,'ozon_category':'Cat','ozon_type':'Type','price':100}
        sig=json.dumps(['FBS',14,'Cat','Type',100],ensure_ascii=False,separators=(',',':'))
        own={'own_rate':True,'commission':14,'review_unverified':False,'reviewed_scheme':'FBS','review_signature':sig,'reviewed_at':now}
        ctx={'scheme':'FBS','ttl_days':30}
        self.assertTrue(E._ozon_rate_is_accepted(p,own,ctx))
        self.assertFalse(E._ozon_rate_is_accepted(p,{**own,'review_signature':'stale'},ctx))
        global_ctx={**ctx,'global_pct':14,'global_confirmed':'1','global_scheme':'FBS','global_verified_at':now}
        self.assertTrue(E._ozon_rate_is_accepted(p,{'own_rate':False},global_ctx))

    def test_ozon_rate_preflight_note_is_transported(self):
        row=E.ozon_row_meta({'article':'RATE','brand':'B','name':'N','price':10},1,rate_accepted=False)[0]
        self.assertIn('ставка вознаграждения Ozon не подтверждена',row[45])
        self.assertFalse(E._ozon_rate_acceptance_map([{'article':'RATE','brand':'B','accepted':False}])[("RATE","B")]['accepted'])
        hinted=E.ozon_row_meta({'article':'RATE','brand':'B','name':'N','price':10,'ozon_category':'Авто','ozon_type':'Тип'},1,
            rate_accepted={'accepted':True,'type_source':'keyword','type_basis':'category_dictionary','pair_status':'unverified'})[0]
        self.assertIn('черновой',hinted[45])
        with self.assertRaises(ValueError):E._ozon_rate_acceptance_map([{'article':'RATE','brand':'B','accepted':1}])

    def test_ozon_reference_status_matches_browser_export_pair(self):
        snapshot={'items':[{'cat':'Авто','type':'Деталь','catId':'1','typeId':'2','path':['Авто','Деталь']}],
                  'allItems':[{'cat':'Авто','type':'Деталь','catId':'1','typeId':'2','path':['Авто','Деталь'],'status':'disabled','vehicle':True}]}
        E.import_ozon_pairs(self.conn,[{'category':'Авто','type':'Деталь'}],replace=True,snapshot=snapshot,scope='auto')
        p={'article':'R','brand':'B','name':'N','price':100,'ozon_category':'Авто','ozon_type':'Деталь',
           'ozon_description_category_id':'1','ozon_type_id':'2'}
        row=E.ozon_row_meta(p,1,reference_snapshot=snapshot)[0]
        self.assertIn('Пара отключена в загруженном снимке',row[44])

    def test_ozon_preflight_checks_template_constraints(self):
        p={'article':'X'*51,'brand':'B','name':'N'*201,'price':10,'ozon_type':'Тип',
           'weight':0.0001,'length':1400,'width':2,'height':1,'barcode':'bad','image_url':'not-url'}
        row=E.ozon_row(p,1,vat='99%')
        self.assertIn('длиннее 50 символов',row[44])
        self.assertIn('название длиннее 200 символов',row[44])
        self.assertIn('ставка НДС',row[44])
        self.assertIn('предел Ozon',row[44])
        self.assertIn('не похожа на прямой файл',row[45])
        self.assertIn('штрихкод не 8–14 цифр',row[45])
    def test_ozon_row_no_invented_price(self):
        r = E.ozon_row({'article': 'F1', 'brand': 'B', 'name': 'X', 'price': 0}, 1, discount_pct=30)
        self.assertEqual(r[3], '')            # нет цены — пустая ячейка даже со скидкой
        self.assertIn('цена не заполнена или 0', r[44])
        r2 = E.ozon_row({'article': 'F1', 'brand': 'B', 'name': 'X', 'price': 100, 'old_price': 150}, 1)
        self.assertEqual(r2[4], 150)          # явная старая цена выше цены
        r3 = E.ozon_row({'article': 'F1', 'brand': 'B', 'name': 'X', 'price': 100}, 1, discount_pct=30)
        self.assertEqual(r3[4], 130)          # надбавка только по выбору продавца

class TestOzonStage2(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
        E.import_rows(self.conn, [
            {'article': 'F100', 'brand': 'BOSCH', 'price': 1000, 'cost': 500},
            {'article': 'F200', 'brand': 'MANN', 'price': 2000, 'cost': 900}], 'test')
    def test_donor_warranty_country(self):
        E.import_donors(self.conn, [{'article': 'F100', 'brand': 'BOSCH',
                                     'warranty': '12 месяцев', 'country': 'Германия'}], 'dict')
        E.enrich_full(self.conn)
        row = self.conn.execute("SELECT warranty,country FROM products WHERE article='F100'").fetchone()
        self.assertEqual(tuple(row), ('12 месяцев', 'Германия'))
    def test_ozon_scope_keys(self):
        data = E.export_ozon_csv_bytes(self.conn, keys={('F200', 'MANN')}).decode('utf-8-sig')
        self.assertIn('F200', data)
        self.assertNotIn('F100', data.split('\n')[1] if len(data.split('\n')) > 1 else '')
    def test_ozon_xlsx(self):
        import io as _io, zipfile
        data = E._xlsx_from_rows(E.OZON_HEADERS, E._ozon_rows_data(self.conn)[0], 'Ozon')
        z = zipfile.ZipFile(_io.BytesIO(data))
        sheet = z.read('xl/worksheets/sheet1.xml').decode('utf-8')
        self.assertIn('Артикул*', sheet)
        self.assertIn('F100', sheet)

class TestOzonStage3(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
        E.import_rows(self.conn, [{'article': 'PAD1', 'brand': 'ATE', 'name': 'Колодки тормозные',
            'category': 'Тормозные колодки', 'price': 2500, 'cost': 1200, 'tnved': '8708309109',
            'ozon_category': 'Автотовары'}], 'test')
    def test_std_dims_exact_fill(self):
        # «Распредвал» — точная запись встроенного словаря приложения (50x10x10 см, 4 кг)
        row, yellow = E.ozon_row_meta({'article': 'X', 'brand': 'B', 'name': 'Распредвал',
            'category': 'Распредвал', 'price': 100}, 1)
        self.assertEqual(yellow, {12, 13, 14, 15})
        self.assertEqual(row[12], 4000)                 # вес 4 кг -> 4000 г
        self.assertEqual((row[13], row[14], row[15]), (100, 100, 500))  # Ш/В/Д мм
        self.assertIn('СТАНДАРТ', row[47])              # отдельная browser-parity provenance колонка
        # реальные данные не перетираются стандартом
        row2, yellow2 = E.ozon_row_meta({'article': 'X', 'brand': 'B', 'name': 'Распредвал',
            'category': 'Распредвал', 'price': 100, 'weight': 5, 'length': 60, 'width': 12, 'height': 12}, 1)
        self.assertEqual(yellow2, set())
        self.assertEqual(row2[12], 5000)
    def test_pairs_fill_and_validate(self):
        E.import_ozon_pairs(self.conn, [{'category': 'Автотовары', 'type': 'Колодки тормозные'}])
        pairs = E._pairs_map(self.conn)
        row, _ = E.ozon_row_meta({'article': 'X', 'brand': 'B', 'name': 'N', 'price': 100,
            'ozon_category': 'Автотовары'}, 1, pairs=pairs)
        self.assertEqual(row[21], 'Колодки тормозные')  # единственный тип категории подставлен
        row2, _ = E.ozon_row_meta({'article': 'X', 'brand': 'B', 'name': 'N', 'price': 100,
            'ozon_category': 'Автотовары', 'ozon_type': 'Чужой тип'}, 1, pairs=pairs)
        self.assertIn('Пары нет среди доступных категорий', row2[44])  # невалидная пара — ошибка
    def test_chz_by_tnved(self):
        row, _ = E.ozon_row_meta({'article': 'X', 'brand': 'B', 'name': 'N', 'price': 100,
            'tnved': '8708309109'}, 1, chz_codes=['8708'])
        self.assertEqual(row[23], '', 'reference TNVED watch-list must not invent a legal marking requirement')
        self.assertIn('ЧЗ по списку', row[45])
        confirmed, _ = E.ozon_row_meta({'article': 'X', 'brand': 'B', 'name': 'N', 'price': 100,
            'tnved': '8708309109', 'mark_required': 'Да'}, 1, chz_codes=['8708'])
        self.assertEqual(confirmed[23], 'Да', 'explicit product data remains authoritative')
        for value, expected in ((True,'Да'),(False,'Нет'),('true','Да'),('false','Нет'),('неизвестно','')):
            with self.subTest(mark_required=value):
                actual,_=E.ozon_row_meta({'article':'X','brand':'B','name':'N','price':100,'markRequired':value},1)
                self.assertEqual(actual[23],expected)
    def test_export_options_are_respected(self):
        p={'article':'X','brand':'B','name':'N','cost':10,'price':20,'effPrice':25,'ozon_target':30,
           'weight':1,'length':3,'width':2,'height':1,'pack':4,'photo_article':'P1','uei_count':'шт.','wholesale_min':'5'}
        sale,_=E.ozon_row_meta(p,1,price_mode='sale',vehicle_type='Грузовые автомобили',
            fast_reviews=True,installment='Да',discount_pct=20)
        self.assertEqual(sale[3],25);self.assertEqual(sale[4],30)
        self.assertEqual((sale[6],sale[7],sale[18],sale[24],sale[27],sale[28],sale[30],sale[38]),
            ('Да','Да','P1',4,'шт.','5','N. Артикул детали: X. Производитель: B.','Грузовые автомобили'))
        templated,_=E.ozon_row_meta({**p,'ozon_description_override':'Rendered from HVC'},1)
        self.assertEqual(templated[30],'Rendered from HVC')
        calc,_=E.ozon_row_meta(p,1,price_mode='ozon_calc')
        self.assertEqual(calc[3],30)
        no_calc,_=E.ozon_row_meta({**p,'ozon_target':None},1,price_mode='ozon_calc')
        self.assertEqual(no_calc[3],'');self.assertIn('Цена Ozon для целевой маржи не найдена',no_calc[44])
    def test_template_and_xlsx(self):
        tpl = E.ozon_template_rows()
        self.assertEqual(len(tpl), 4)
        self.assertEqual(len(tpl[1]), 46)
        self.assertEqual(len(E.OZON_HEADERS),48)
        import io as _io, zipfile
        data = E.export_ozon_xlsx_bytes(self.conn)
        z = zipfile.ZipFile(_io.BytesIO(data))
        sheet = z.read('xl/worksheets/sheet1.xml').decode('utf-8')
        self.assertIn('Название товара', sheet)         # шапка шаблона
        self.assertIn('xl/styles.xml', z.namelist())    # стили для заливки

class TestPerfBasics(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
    def test_wal_mode_on(self):
        mode = self.conn.execute('PRAGMA journal_mode').fetchone()[0]
        self.assertEqual(str(mode).lower(), 'wal')
    def test_gzip_helper(self):
        import gzip as _gz
        class FakeH: headers = {'Accept-Encoding': 'gzip, deflate'}
        body = b'{"ok": true, "data": "' + b'x' * 5000 + b'"}'
        out, extra = E.Handler._maybe_gzip(FakeH(), body)
        self.assertEqual(extra.get('Content-Encoding'), 'gzip')
        self.assertLess(len(out), len(body))
        self.assertEqual(_gz.decompress(out), body)
        small, extra2 = E.Handler._maybe_gzip(FakeH(), b'{}')
        self.assertEqual((small, extra2), (b'{}', {}))  # мелкие ответы не сжимаем

class TestIncrementalRecalc(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
        self.st = {'tax_mode': 'usn6', 'target_margin': 20, 'min_profit': 150}
        E.import_rows(self.conn, [
            {'article': f'A{i}', 'brand': 'B', 'name': 'Деталь', 'price': 1000 + i * 100,
             'cost': 500, 'sales': 10, 'weight': 0.3} for i in range(3)], 'test')
    def test_incremental_flow(self):
        r1 = E.recalc_catalog(self.conn, self.st)
        self.assertEqual(r1['recalculated'], 3)
        r2 = E.recalc_catalog(self.conn, self.st)
        self.assertEqual((r2['recalculated'], r2['skipped']), (0, 3))   # ничего не изменилось
        self.assertEqual(r2['profitable'], r1['profitable'])             # итоги по всей таблице
        E.import_rows(self.conn, [{'article': 'A1', 'brand': 'B', 'price': 5000, 'cost': 500}], 'test')
        r3 = E.recalc_catalog(self.conn, self.st)
        self.assertEqual((r3['recalculated'], r3['skipped']), (1, 2))   # только изменённая строка
        p = self.conn.execute("SELECT profit FROM eco_results WHERE article='A1'").fetchone()[0]
        self.assertGreater(p, 3000)                                      # результат правда обновился
        r4 = E.recalc_catalog(self.conn, {**self.st, 'target_margin': 30})
        self.assertEqual(r4['recalculated'], 3)                          # смена настроек — все строки
        r5 = E.recalc_catalog(self.conn, self.st, force=True)
        self.assertEqual(r5['recalculated'], 3)                          # force — полный пересчёт

class TestOneFilePaths(unittest.TestCase):
    def test_app_html_found_in_bundle(self):
        import tempfile, pathlib
        tmp = pathlib.Path(tempfile.mkdtemp())
        (tmp / 'index.html').write_text('<html>app</html>', encoding='utf-8')
        old_b, old_base = E.BUNDLE, E.BASE
        E.BUNDLE, E.BASE = tmp, tmp / 'engine'
        try:
            self.assertEqual(E._app_html_path(), tmp / 'index.html')
        finally:
            E.BUNDLE, E.BASE = old_b, old_base
    def test_assets_found_in_bundle(self):
        import tempfile, pathlib
        tmp = pathlib.Path(tempfile.mkdtemp())
        (tmp / 'ozon_template.json').write_text('[["g"],["h"],["m"],["x"]]', encoding='utf-8')
        old_b, old_data = E.BUNDLE, E.DATA
        E.BUNDLE, E.DATA = tmp, tmp / 'nope'
        E._ASSET_CACHE.pop('ozon_template.json', None)
        try:
            self.assertEqual(len(E.ozon_template_rows()), 4)
        finally:
            E.BUNDLE, E.DATA = old_b, old_data
            E._ASSET_CACHE.pop('ozon_template.json', None)

class TestDiag(unittest.TestCase):
    def test_diag_fields(self):
        import tempfile, pathlib, json as _json
        tmp = pathlib.Path(tempfile.mkdtemp())
        (tmp / 'index.html').write_text('<head></head><script>/*! xlsx lib */</script>', encoding='utf-8')
        old_b, old_base = E.BUNDLE, E.BASE
        E.BUNDLE, E.BASE = tmp, tmp / 'engine'
        try:
            p = E._app_html_path()
            txt = p.read_text(encoding='utf-8')
            self.assertTrue('<script>/*! xlsx' in txt)
            self.assertTrue(len(_json.dumps({'size': p.stat().st_size})) > 0)
        finally:
            E.BUNDLE, E.BASE = old_b, old_base

class TestExternalXlsx(unittest.TestCase):
    def test_extract_and_serve_markup(self):
        html = '<head></head><script>/*! xlsx встроен офлайн (v11) */\nvar XLSX={};/* xlsx.js */</script><script>app</script>'
        out = E._extract_xlsx(html)
        self.assertIn('<script src="/lib/xlsx.js"></script>', out)
        self.assertNotIn('var XLSX', out)
        self.assertIn(b'xlsx.js', E._XLSX_JS)
        self.assertEqual(E._extract_xlsx('<html>без либы</html>'), '<html>без либы</html>')

class TestSqlExportSelection(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp); E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
        E.import_rows(self.conn, [
            {'article': 'A1', 'brand': 'BOSCH', 'name': 'Фильтр', 'price': 1000, 'cost': 600},
            {'article': 'A2', 'brand': 'MANN', 'name': 'Фильтр 2', 'price': 2000, 'cost': 900}], 'test')
    def test_catalog_keys_filter(self):
        data = E.export_catalog_csv_bytes(self.conn, keys=[('A1', 'BOSCH')])
        self.assertIn('A1', data.decode('utf-8-sig'))
        self.assertNotIn('A2', data.decode('utf-8-sig'))
        x = E.export_catalog_xlsx_bytes(self.conn, keys=[('A2', 'MANN')])
        self.assertTrue(x.startswith(b'PK'))
    def test_ozon_xlsx_keys(self):
        x = E.export_ozon_xlsx_bytes(self.conn, keys={('A1', 'BOSCH')})
        self.assertTrue(x.startswith(b'PK'))

class TestAuditFixes133(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp); E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        E.TOKEN_PATH = pathlib.Path(self.tmp) / 'token.txt'; E._TOKEN_CACHE = None
        E.SECRETS_PATH = pathlib.Path(self.tmp) / 'secrets.json'
        self.conn = E.db()
    def test_sqlite_backup_http_download_restore_requires_explicit_confirmation(self):
        import threading,http.client
        from http.server import ThreadingHTTPServer
        E.import_rows(self.conn,[{'article':'BACKUP-1','brand':'B','name':'before'}],'seed')
        srv=ThreadingHTTPServer(('127.0.0.1',0),E.Handler);threading.Thread(target=srv.serve_forever,daemon=True).start()
        try:
            port=srv.server_address[1]
            def request(method,path,body=None,headers=None):
                c=http.client.HTTPConnection('127.0.0.1',port,timeout=20)
                c.request(method,path,body=body,headers=headers or {});r=c.getresponse();data=r.read();status=r.status;c.close();return status,data
            status,backup=request('GET','/backup/sqlite',headers={'X-UC-Token':E.get_token()})
            self.assertEqual(status,200);self.assertTrue(backup.startswith(b'SQLite format 3'))
            E.import_rows(self.conn,[{'article':'BACKUP-2','brand':'B'}],'later')
            headers={'X-UC-Token':E.get_token(),'Content-Type':'application/vnd.sqlite3','Content-Length':str(len(backup))}
            status,data=request('POST','/backup/sqlite/restore',backup,headers)
            self.assertEqual(status,400)
            headers['X-UC-Confirm-Restore']='yes'
            status,data=request('POST','/backup/sqlite/restore',backup,headers)
            self.assertEqual(status,200,data)
            self.assertEqual([r[0] for r in self.conn.execute('SELECT article FROM products ORDER BY article')],['BACKUP-1'])
        finally:srv.shutdown();srv.server_close()

    def test_default_xlsx_route_uses_file_backed_export(self):
        import threading,json,http.client,zipfile,io
        from http.server import ThreadingHTTPServer
        E.import_rows(self.conn,[{'article':'XLSX-1','brand':'B','name':'streamed'}],'seed')
        srv=ThreadingHTTPServer(('127.0.0.1',0),E.Handler);threading.Thread(target=srv.serve_forever,daemon=True).start()
        try:
            c=http.client.HTTPConnection('127.0.0.1',srv.server_address[1],timeout=20)
            body=json.dumps({}).encode();c.request('POST','/export/catalog.xlsx',body,{'X-UC-Token':E.get_token(),'Content-Type':'application/json','Content-Length':str(len(body))})
            response=c.getresponse();payload=response.read();self.assertEqual(response.status,200);self.assertTrue(payload.startswith(b'PK'))
            self.assertEqual(E.rows_from_xlsx_bytes(payload)[0]['article'],'XLSX-1')
            c.close()
            body=json.dumps({'columns':[['article','SKU'],['price','Цена']],'column_meta':[{'key':'article','width':20,'format':'@'},{'key':'price','width':15,'format':'0.00'}],'protect':True}).encode()
            c=http.client.HTTPConnection('127.0.0.1',srv.server_address[1],timeout=20);c.request('POST','/export/catalog.xlsx',body,{'X-UC-Token':E.get_token(),'Content-Type':'application/json','Content-Length':str(len(body))})
            response=c.getresponse();formatted=response.read();self.assertEqual(response.status,200)
            with zipfile.ZipFile(io.BytesIO(formatted)) as z:
                self.assertIn('0.00',z.read('xl/styles.xml').decode());self.assertIn(b'<sheetProtection',z.read('xl/worksheets/sheet1.xml'))
            c.close()
            body=json.dumps({'columns':[['article','SKU'],['price','Цена']],'column_meta':[{'key':'article','width':20,'format':'@'},{'key':'price','width':15,'format':'0.00'}],'sheets':[{'name':'SKU','indices':[0]},{'name':'Price','indices':[0,1]}]}).encode()
            c=http.client.HTTPConnection('127.0.0.1',srv.server_address[1],timeout=20);c.request('POST','/export/catalog.xlsx',body,{'X-UC-Token':E.get_token(),'Content-Type':'application/json','Content-Length':str(len(body))})
            response=c.getresponse();multisheet=response.read();self.assertEqual(response.status,200)
            with zipfile.ZipFile(io.BytesIO(multisheet)) as z:
                book=z.read('xl/workbook.xml').decode();self.assertIn('name="SKU"',book);self.assertIn('name="Price"',book)
            c.close()
        finally:srv.shutdown();srv.server_close()

    def test_volume_preserved(self):  # A2
        E.import_rows(self.conn, [{'article': 'V1', 'brand': 'B', 'price': 100, 'volume': 2.5}], 't')
        self.assertEqual(self.conn.execute("SELECT volume FROM products WHERE article='V1'").fetchone()[0], 2.5)
        E.import_rows(self.conn, [{'article': 'V1', 'brand': 'B', 'price': 100}], 't')  # без объёма — не затирать
        self.assertEqual(self.conn.execute("SELECT volume FROM products WHERE article='V1'").fetchone()[0], 2.5)
    def test_host_check_and_token(self):  # A1 + A7
        import threading, http.client
        from http.server import ThreadingHTTPServer
        srv = ThreadingHTTPServer(('127.0.0.1', 0), E.Handler)
        server_thread=threading.Thread(target=srv.serve_forever, daemon=True)
        server_thread.start()
        try:
            port = srv.server_address[1]
            c = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
            c.request('GET', '/health', headers={'Host': 'evil.example.com'})
            with c.getresponse() as response:
                self.assertEqual(response.status, 403)
                response.read()
            c.close()
            c = http.client.HTTPConnection('127.0.0.1', port, timeout=5)
            c.request('GET', '/health')
            with c.getresponse() as response:
                self.assertEqual(response.status, 200)
                response.read()
            c.close()
        finally:
            srv.shutdown()
            srv.server_close()
            server_thread.join(timeout=5)
    def test_secret_roundtrip_passthrough(self):  # A3 (на не-Windows — passthrough)
        E.save_secret('UC_MAIL_PASSWORD', 'pw123')
        self.assertEqual(E.secrets().get('UC_MAIL_PASSWORD'), 'pw123')

class TestAudit2Fixes135(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp); E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
    def test_missing_fields_not_clobbered(self):  # B1
        E.import_rows(self.conn, [{'article': 'A1', 'brand': 'B', 'price': 1000, 'cost': 600,
                                   'stock': 50, 'sales': 10, 'weight': 1.5, 'length': 10, 'width': 10, 'height': 10}], 'full')
        E.import_rows(self.conn, [{'article': 'A1', 'brand': 'B', 'price': 1100}], 'price-only')
        r = self.conn.execute("SELECT price,stock,sales,weight,length FROM products WHERE article='A1'").fetchone()
        self.assertEqual(tuple(r), (1100.0, 50.0, 10.0, 1.5, 10.0))
        E.import_rows(self.conn, [{'article': 'A1', 'brand': 'B', 'stock': 0}], 'zero')  # явный 0 — честный
        self.assertEqual(self.conn.execute("SELECT stock FROM products WHERE article='A1'").fetchone()[0], 0.0)
    def test_zip_limits(self):  # B3
        import io as _io, zipfile
        buf = _io.BytesIO()
        with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
            for i in range(201): z.writestr('f%d.csv' % i, 'a;b\n1;2\n')
        with self.assertRaises(ValueError): E.files_from_zip(buf.getvalue())
    def test_barcode_not_article(self):  # B7
        rows = E.rows_from_csv_bytes('Штрихкод;Артикул;Цена\n460001;ART1;100\n'.encode('utf-8'))
        self.assertEqual(rows[0]['article'], 'ART1')
    def test_db_reinit_same_path(self):  # B4: повторные db() не падают и схема готова
        c2 = E.db(); self.assertIsNotNone(c2.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='products'").fetchone())

class TestSecretsB6(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp); E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        E.SECRETS_PATH = pathlib.Path(self.tmp) / 'secrets.json'
        self.conn = E.db()
    def test_save_and_delete_secret(self):
        E.save_secret('UC_SET_wbApiToken', 'tok123')
        self.assertEqual(E.secrets().get('UC_SET_wbApiToken'), 'tok123')
        E.save_secret('UC_SET_wbApiToken', '')
        self.assertNotIn('UC_SET_wbApiToken', E.secrets())

class TestSupplierHeaders139(unittest.TestCase):
    def test_moskow_supplier_csv(self):
        # реальный формат поставщика: Бренд;Каталожный номер;Описание;Остаток;...;Цена;Штрихкод;ТН ВЭД (cp1251)
        text = ('Бренд;Каталожный номер;Описание;Остаток;Кратность отгрузки;Валюта;Цена;Штрихкод;ТН ВЭД\r\n'
                'METELLI;01-2497;Втулка клапана VOLVO;1;1;RUB;149.86;000403;8708999797\r\n'
                'KYB;441040;Амортизатор AUDI;2;1;RUB;4434.5;000441;\r\n')
        rows = E.rows_from_csv_bytes(text.encode('cp1251'))
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]['article'], '01-2497')
        self.assertEqual(rows[0]['brand'], 'METELLI')
        self.assertEqual(str(rows[0]['name']), 'Втулка клапана VOLVO')
        self.assertEqual(str(rows[0]['barcode']), '000403')
        self.assertEqual(float(str(rows[0]['price']).replace(',', '.')), 149.86)

class TestEnrichFields140(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp); E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
    def test_browser_enrichment_columns(self):
        text = ('Бренд;Каталожный номер;Описание;Себестоимость;Аналоги;Группа артикулов;Валюта;Мин. остаток;Объём;ID категории Ozon;Статус Честного знака;Невыкуп\r\n'
                'BOSCH;F100;Фильтр;600;F200;GRP1;RUB;5;1.25;12345;Не требуется;12\r\n')
        rows = E.rows_from_csv_bytes(text.encode('cp1251'))
        self.assertEqual(len(rows), 1)
        E.import_rows(self.conn, rows, 'test')
        r = self.conn.execute("SELECT cost,analog_list,group_articles,currency,min_stock,volume,ozon_description_category_id,mark_status,no_buy_pct FROM products WHERE article='F100'").fetchone()
        self.assertEqual(tuple(r), (600.0, 'F200', 'GRP1', 'RUB', 5.0, 1.25, '12345', 'Не требуется', 12.0))
    def test_new_fields_not_clobbered_when_absent(self):
        E.import_rows(self.conn, [{'article': 'A1', 'brand': 'B', 'currency': 'RUB', 'min_stock': 3}], 't')
        E.import_rows(self.conn, [{'article': 'A1', 'brand': 'B', 'price': 10}], 't')
        r = self.conn.execute("SELECT currency,min_stock FROM products WHERE article='A1'").fetchone()
        self.assertEqual(tuple(r), ('RUB', 3.0))

class TestXlsxStdlib141(unittest.TestCase):
    def test_engine_written_xlsx(self):
        # книга, записанная самим движком (inlineStr), читается без openpyxl
        data = E._xlsx_from_rows(['Артикул', 'Бренд', 'Цена'], [['F100', 'BOSCH', 700]], 'Лист')
        rows = E._xlsx_sheet_rows(data)
        self.assertEqual(rows[0][0], 'Артикул')
        self.assertEqual(rows[1][0], 'F100')
        self.assertEqual(rows[1][2], 700)
    def test_shared_strings_xlsx(self):
        import io as _io, zipfile
        buf = _io.BytesIO()
        ss = ('<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="4" uniqueCount="4">'
              '<si><t>Артикул</t></si><si><t>Цена</t></si><si><t>ART1</t></si><si><t>BOSCH</t></si></sst>')
        sheet = ('<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
                 '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>'
                 '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>1500</v></c></row></sheetData></worksheet>')
        with zipfile.ZipFile(buf, 'w') as z:
            z.writestr('xl/sharedStrings.xml', ss); z.writestr('xl/worksheets/sheet1.xml', sheet)
        rows = E.rows_from_xlsx_bytes(buf.getvalue())
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['article'], 'ART1')
        out = E.rows_from_xlsx_bytes(E._xlsx_from_rows(['Артикул', 'Бренд', 'Цена'], [['F100', 'BOSCH', 700]], 'Лист'))
        self.assertEqual(out[0]['article'], 'F100')

class TestDiskFull142(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp); E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        E.TOKEN_PATH = pathlib.Path(self.tmp) / 'token.txt'; E._TOKEN_CACHE = None
        self.conn = E.db()
    def test_diag_has_disk_fields(self):
        h = E.Handler.__new__(E.Handler)
        sent = {}
        h._send = lambda code, obj: sent.update(code=code, obj=obj)
        # эмулируем _send_disk_full без сокета
        E.Handler._send_disk_full(h)
        self.assertEqual(sent['code'], 507)
        self.assertIn('Не хватает места', sent['obj']['error'])

class TestProtocol(unittest.TestCase):
    def test_register_protocol_graceful(self):
        # на не-Windows и без реестра — тихий False, без исключений
        self.assertIn(E.register_protocol(), (True, False))

class TestImportEnrich(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp)
        E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
    def test_import_file_bytes(self):
        res = E.import_file_bytes(self.conn, 'price.csv',
            'Артикул;Бренд;Цена\nF100;BOSCH;700\n'.encode('utf-8'))
        self.assertEqual(res['imported'], 1)
    def test_http_import_file_no_hang(self):
        # регрессия v12.9.105: do_POST читал тело как JSON до обработчика файла -> зависание
        import pathlib, threading, urllib.request
        from http.server import ThreadingHTTPServer
        E.TOKEN_PATH = pathlib.Path(self.tmp) / 'token.txt'
        srv = ThreadingHTTPServer(('127.0.0.1', 0), E.Handler)
        server_thread=threading.Thread(target=srv.serve_forever, daemon=True)
        server_thread.start()
        try:
            req = urllib.request.Request(
                f'http://127.0.0.1:{srv.server_address[1]}/import/file',
                data='Артикул;Бренд;Цена\nF100;BOSCH;700\n'.encode('utf-8'), method='POST',
                headers={'X-UC-Token': E.get_token(), 'X-Filename': 'price.csv',
                         'Content-Type': 'application/octet-stream'})
            import json as _json
            with urllib.request.urlopen(req, timeout=10) as r:
                self.assertEqual(_json.loads(r.read())['imported'], 1)
        finally:
            srv.shutdown()
            srv.server_close()
            server_thread.join(timeout=5)
    def test_import_csv_cp1251(self):
        # аудит v12.9.106: браузерный импорт умеет windows-1251 — движок обязан тоже
        res = E.import_file_bytes(self.conn, 'price.csv',
            'Артикул;Бренд;Цена\nF100;BOSCH;700\n'.encode('cp1251'))
        self.assertEqual(res['imported'], 1)
    def test_enrich_partial_dims_not_overwritten(self):
        # аудит v12.9.106: заполняются только пустые компоненты габаритов
        E.import_rows(self.conn, [
            {'article': 'F100', 'brand': 'BOSCH', 'price': 700, 'cost': 400,
             'weight': 0.3, 'length': 10, 'width': 6, 'height': 6, 'oe_numbers': 'OE1'},
            {'article': 'F200', 'brand': 'MANN', 'price': 800, 'cost': 450,
             'weight': 9.9, 'oe_numbers': 'OE1'}], 'test')  # вес свой, габаритов нет
        E.enrich_oe(self.conn)
        row = self.conn.execute("SELECT weight, length FROM products WHERE article='F200'").fetchone()
        self.assertEqual(row[0], 9.9)   # свой вес не перетёрт донором
        self.assertEqual(row[1], 10)    # пустая длина заполнена
    def test_enrich_transitive(self):
        E.import_rows(self.conn, [
            {'article': 'F100', 'brand': 'BOSCH', 'name': 'Фильтр', 'price': 700, 'cost': 400,
             'weight': 0.3, 'length': 10, 'width': 6, 'height': 6, 'oe_numbers': 'OE1'},
            {'article': 'F200', 'brand': 'MANN', 'name': '', 'price': 800, 'cost': 450, 'oe_numbers': 'OE1, OE2'},
            {'article': 'F300', 'brand': 'MAHLE', 'name': '', 'price': 900, 'cost': 500, 'oe_numbers': 'OE2'}], 'test')
        res = E.enrich_oe(self.conn)
        self.assertEqual(res['groups'], 1)  # F100-F200-F300 одна транзитивная группа
        row = self.conn.execute("SELECT name, analog_list FROM products WHERE article='F300'").fetchone()
        self.assertEqual(row[0], 'Фильтр')            # название подтянулось через цепочку OE
        self.assertIn('F100', row[1])                 # аналоги дописаны
        dims = self.conn.execute("SELECT length FROM products WHERE article='F200'").fetchone()
        self.assertEqual(dims[0], 10)                 # габариты заполнены от донора группы


class TestDiskPreflight144(unittest.TestCase):
    def test_ensure_free_space_raises(self):
        import unittest.mock as mock
        U = collections.namedtuple('U', 'total used free')
        with mock.patch('shutil.disk_usage', return_value=U(10**9, 10**9, 1024)):
            self.assertRaises(E.DiskFullError, E.ensure_free_space, 1000)
    def test_import_file_rejects_before_write(self):
        import tempfile, pathlib
        tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(tmp); E.DB_PATH = pathlib.Path(tmp) / 't.db'
        conn = E.db()
        import unittest.mock as mock
        U = collections.namedtuple('U', 'total used free')
        with mock.patch('shutil.disk_usage', return_value=U(10**9, 10**9, 1024)):
            self.assertRaises(E.DiskFullError, E.import_file_bytes, conn, 'p.csv',
                'Артикул;Бренд;Цена\nF1;B;10\n'.encode('utf-8'))
        self.assertEqual(conn.execute('SELECT COUNT(*) c FROM products').fetchone()['c'], 0)

class TestSqlParity145(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp); E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
    def test_enrich_only_first_file(self):
        E.import_file_bytes(self.conn, 'price.csv', 'Артикул;Бренд;Цена\nF100;BOSCH;700\n'.encode('utf-8'))
        res = E.import_file_bytes(self.conn, 'cross.csv',
            'Артикул;Бренд;Название\nF100;BOSCH;Фильтр\nF999;BOSCH;Чужой\n'.encode('utf-8'), enrich_only=True)
        self.assertEqual(res['skipped_outside_price'], 1)
        rows = self.conn.execute('SELECT article,name FROM products ORDER BY article').fetchall()
        self.assertEqual(len(rows), 1)  # новый SKU из второго файла не создан
        self.assertEqual(rows[0]['name'], 'Фильтр')  # а существующий обогатился
    def test_norm_keys_and_quarantine(self):
        E.import_rows(self.conn, [{'article': 'F 100', 'brand': 'BOSCH', 'oe_numbers': 'OE1'}], 't')
        E.import_donors(self.conn, [{'article': 'F-100', 'brand': 'bosch', 'name': 'Фильтр', 'category': 'Фильтры'}], 'd')
        res = E.enrich_full(self.conn)
        self.assertEqual(res['filled']['name'], 1)  # нормализованная пара совпала
        self.assertEqual(res['filled']['category'], 1)
    def test_quarantine_conflicting_norm(self):
        E.import_rows(self.conn, [{'article': 'A-1', 'brand': 'X', 'oe_numbers': 'OE9'},
                                  {'article': 'A 1', 'brand': 'X', 'name': 'Другой'}], 't')
        E.import_donors(self.conn, [{'article': 'A1', 'brand': 'X', 'name': 'Не должен попасть'}], 'd')
        res = E.enrich_full(self.conn)
        self.assertGreaterEqual(res['quarantined'], 2)
        got = self.conn.execute("SELECT name FROM products WHERE article='A-1'").fetchone()['name']
        self.assertEqual(got, '')  # спорная идентичность не обогатилась
    def test_calc_row_overrides_and_multiplicity(self):
        st = {'commission_pct': 14, 'transfer_pct': 1.5, 'last_mile': 25, 'handover': 10,
              'pack': 18, 'transit': 30, 'tax_regime': 'usn_income_6', 'tax_pct': 6, 'target_margin': 20}
        base = E.calc_row({'article': 'A', 'price': 1000, 'cost': 500, 'sales': 10}, st)
        own = E.calc_row({'article': 'A', 'price': 1000, 'cost': 500, 'sales': 10, 'ozon_commission': 30}, st)
        self.assertGreater(own['total'], base['total'])  # своя ставка SKU важнее настроек
        mult = E.calc_row({'article': 'A', 'price': 1000, 'cost': 100, 'sales': 10, 'multiplicity': 3}, st)
        plain = E.calc_row({'article': 'A', 'price': 1000, 'cost': 100, 'sales': 10}, st)
        self.assertGreater(mult['total'], plain['total'])  # кратность подняла себестоимость
    def test_group_articles_filled(self):
        E.import_rows(self.conn, [{'article': 'G1', 'brand': 'B', 'oe_numbers': 'OEG'},
                                  {'article': 'G2', 'brand': 'B', 'oe_numbers': 'OEG'}], 't')
        res = E.enrich_full(self.conn)
        self.assertEqual(res['filled']['group_articles'], 2)


class TestBrowserParity146(unittest.TestCase):
    ST = {'commission_pct': 14, 'transfer_pct': 1.5, 'last_mile': 25, 'handover': 10,
          'pack': 18, 'transit': 30, 'tax_regime': 'usn_income_6', 'tax_pct': 6, 'target_margin': 20,
          'ozon': {'fulfillment': 'FBS', 'logistics_manual': 100, 'processing': 0,
                   'last_mile': 25, 'handover_mode': 'sc', 'handover_fee': 10,
                   'units_per_shipment': 1, 'nonstd_enabled': True, 'nonstd_pct': 3, 'nonstd_cap': 280}}
    def test_full_browser_sql_calculation_differential(self):
        import json,pathlib,subprocess
        base={'activeFulfillment':'FBS','ozonCommissionPct':14,'ozonAcquiringPct':1.5,
              'ozonLastMileFixed':25,'ozonHandoverFee':10,'fbsPack':18,'fbsPackTransit':30,
              'taxRegime':'usn_income_6','taxPct':6,'tgtMargin':20,'fbsUnred':0,
              'ozonLogisticsManual':100,'calcStdDims':False}
        cases=[]
        rows=[
            ({'article':'OZ-1','brand':'B','price':1000,'cost':500,'sales':10,'weight':2,'length':20,'width':15,'height':10,'ozon_logistics':100},'OZON',{}),
            ({'article':'OZ-2','brand':'B','price':1800,'cost':700,'sales':7,'weight':3,'length':30,'width':20,'height':10,'ozon_logistics':180,'no_buy_pct':25,'ozon_commission':18,'ozon_nonstd':'да'},'OZON',{'ozonNonStdEnabled':'1','ozonNonStdPct':4,'ozonNonStdCapRub':250}),
            ({'article':'WB-1','brand':'B','price':1200,'cost':600,'sales':8,'weight':2,'length':25,'width':15,'height':10,'stock':4,'category':'Автозапчасти'},'WB',{'wbCommissionPct':17,'wbAcquiringPct':1.8,'wbWarehouseCoeff':1.4,'wbBoostPct':3}),
            ({'article':'MM-1','brand':'B','price':900,'cost':400,'sales':6,'weight':1,'length':15,'width':12,'height':8,'mm_logistics':40,'mm_commission':13},'MM',{'mmCommissionPct':13,'mmFbsLogisticsPerUnit':40,'mmAdditionalLoyaltyPct':2}),
            ({'article':'YM-1','brand':'B','price':1500,'cost':700,'sales':9,'weight':2,'length':20,'width':15,'height':10,'ym_processing_per_unit':35},'YM',{'ymProcessingPerUnit':35,'autoPartsFallbackPct':47}),
            ({'article':'AV-1','brand':'B','price':800,'cost':350,'sales':5,'weight':1,'length':12,'width':10,'height':5,'avito_commission':7,'avito_listing_fee':5},'AVITO',{'avitoCommissionPct':7,'avitoListingFeePerUnit':5}),
            ({'article':'OZ-FBO','brand':'B','price':2400,'cost':900,'sales':12,'weight':5,'length':35,'width':25,'height':15,'ozon_logistics':220,'no_buy_pct':12,'promoPrice':2100},'OZON',{'activeFulfillment':'FBO','ozonStoragePerLDayManual':0.4,'ozonStorageDaysPerUnit':20,'ozonFboProcessingManual':45,'ozonNonStdEnabled':'0'}),
            ({'article':'WB-FBO','brand':'B','price':1800,'cost':850,'sales':15,'weight':7,'length':40,'width':30,'height':20,'stock':6,'category':'Автозапчасти'},'WB',{'activeFulfillment':'FBO','wbCommissionPct':19,'wbStoragePerLDay':0.3,'wbStorageDaysPerUnit':14,'wbAcceptanceFee':5}),
            ({'article':'MM-FBO','brand':'B','price':1100,'cost':500,'sales':11,'weight':2,'length':20,'width':15,'height':8,'mm_storage_per_unit':12},'MM',{'activeFulfillment':'FBO','mmCommissionPct':15,'mmStoragePerUnit':12,'mmAdditionalLoyaltyPct':4}),
            ({'article':'YM-FBO','brand':'B','ym_found':0,'price':2200,'cost':1000,'sales':8,'weight':3,'length':30,'width':20,'height':12,'ym_storage_per_sale':8},'YM',{'activeFulfillment':'FBO','ymStoragePerSale':8,'autoPartsFallbackPct':47}),
            ({'article':'AV-PRO','brand':'B','price':90,'cost':40,'sales':3,'weight':0.3,'length':8,'width':6,'height':4},'AVITO',{'avitoProMinEnabled':True,'avitoCommissionPct':0,'avitoSellerDeliveryDiscount':15}),
            ({'article':'OZ-INVALID','brand':'B','price':1000,'cost':500,'sales':10,'weight':2,'length':20,'width':15,'height':10,'ozon_logistics':100,'no_buy_pct':100},'OZON',{}),
            ({'article':'OZ-ANOM','brand':'B','price':1000,'cost':500,'sales':10,'weight':2,'length':20,'width':15,'height':10,'ozon_logistics':100,'dimension_context':'{\"blocked\":true}'},'OZON',{}),
            ({'article':'OZ-MODE','brand':'B','price':1000,'cost':500,'sales':10,'weight':2,'length':20,'width':15,'height':10,'ozon_logistics':100},'OZON',{'activeFulfillment':'SELECT_MODE'}),
            ({'article':'OZ-REALFBS','brand':'B','price':1750,'cost':760,'sales':4,'weight':3.2,'length':28,'width':19,'height':11,
              'ozon_realfbs_delivery':145,'ozon_failed_cost':65,'ozon_commission':21,'no_buy_pct':12},'OZON',{'activeFulfillment':'REALFBS','ozonRealFbsServiceFeeRub':31,'ozonRealFbsUnitsPerShipment':2}),
        ]
        for row,scope,extra in rows:
            cases.append({'row':row,'settings':{**base,**extra,'activeMarketplace':scope}})
        # Exercise low/high prices, zero/one/many monthly sales and return-rate
        # arithmetic for every marketplace using the same browser reference.
        # These deterministic boundary-like values catch rounding and default
        # handling regressions beyond the hand-selected feature fixtures above.
        for scope in ('OZON','WB','YM','MM','AVITO'):
            for idx,(price,cost,sales,no_buy) in enumerate(((99.99,40.01,0,0),(1000.05,500.02,1,17),(4321.99,1800.25,19,63))):
                row={'article':f'BOUND-{scope}-{idx}','brand':'B','price':price,'cost':cost,'sales':sales,
                    'weight':1.7,'length':19.5,'width':11.2,'height':7.3,'no_buy_pct':no_buy,
                    'stock':3,'category':'Автозапчасти','ozon_logistics':87,'ozon_commission':16.5,
                    'wb_commission':15.3,'mm_logistics':33,'mm_commission':14.2,
                    'ym_found':1,'ym_processing_per_unit':27,'avito_commission':6.5,'avito_listing_fee':4.25}
                cases.append({'row':row,'settings':{**base,'activeMarketplace':scope}})
            unavailable_row={'article':f'UNAVAILABLE-{scope}','brand':'B','price':1000,'cost':400,'sales':5,
                'weight':1,'length':20,'width':10,'height':5,'no_buy_pct':100,'ym_found':1}
            cases.append({'row':unavailable_row,'settings':{**base,'activeMarketplace':scope}})
            cases.append({'row':{**unavailable_row,'article':f'MODE-{scope}','no_buy_pct':0},
                'settings':{**base,'activeMarketplace':scope,'activeFulfillment':'SELECT_MODE'}})
        ref=pathlib.Path(__file__).resolve().parents[2]/'tests/economics-browser-reference.js'
        output=subprocess.run(['node',str(ref)],input=json.dumps(cases,ensure_ascii=False),text=True,capture_output=True,check=True)
        browser=json.loads(output.stdout)
        self.assertEqual(len(browser),len(cases))
        compared_scopes=set()
        for i,(case,expected) in enumerate(zip(cases,browser)):
            if expected['metrics']['mp'].get('inputUnavailable') or expected['metrics']['mp'].get('returnRateInvalid'):
                actual=E.calc_row(case['row'],expected['settings'])
                self.assertEqual((actual['profit'],actual['total'],actual['break_even'],actual['target']),(0,0,0,0),
                    f'SQL must quarantine unavailable browser calculation fixture {i}')
                continue
            actual=E.calc_row(case['row'],expected['settings'])
            for key in ('profit','total','margin','roi','break_even','target','commission','tax','returns'):
                self.assertAlmostEqual(float(actual[key]),float(expected['metrics'][key]),delta=0.02,
                    msg=f'browser/SQL {case["settings"]["activeMarketplace"]} {key} mismatch fixture {i}: {case["row"]}')
            compared_scopes.add(case['settings']['activeMarketplace'])
        self.assertEqual(compared_scopes,{'OZON','WB','YM','MM','AVITO'})

    def test_browser_formula_hand_calc(self):
        # price 1000, cost 500: comm 140, transfer 15, logistics 100, last_mile 25,
        # handover 10, pack 18, transit 30, no_buy 0 -> parts 838, tax 6% = 60, total 898
        r = E.calc_row({'article': 'A', 'brand': 'B', 'price': 1000, 'cost': 500, 'sales': 10}, dict(self.ST))
        self.assertAlmostEqual(r['total'], 898, delta=0.011)
        self.assertAlmostEqual(r['profit'], 102, delta=0.011)
        self.assertEqual(r['brand'], 'B')
    def test_no_buy_and_nonstd(self):
        st = dict(self.ST); st['no_buy_pct'] = 0
        r = E.calc_row({'article': 'A', 'price': 1000, 'cost': 500, 'sales': 10,
                        'no_buy_pct': 10, 'weight': 30}, st)
        # failed=2*100+25=225; returns=225*10/90=25; nonstd=min(30,280)=30
        # parts=500+140+15+100+25+10+18+30+25+30=893; tax 60; total 953
        self.assertAlmostEqual(r['total'], 953, delta=0.011)
    def test_old_path_kept_without_ozon(self):
        st = {k: v for k, v in self.ST.items() if k != 'ozon'}
        r = E.calc_row({'article': 'A', 'price': 1000, 'cost': 500, 'sales': 10}, st)
        self.assertGreater(r['total'], 0)

class TestParityRecheck146(unittest.TestCase):
    ST = TestBrowserParity146.ST
    def test_default_and_category_no_buy(self):
        st = dict(self.ST); st['no_buy_pct'] = 8
        r = E.calc_row({'article': 'A', 'price': 1000, 'cost': 500, 'sales': 10}, st)
        # failed=225, returns=225*8/92=19.565..; parts=838+19.57=857.57, tax 60 -> 917.57
        self.assertAlmostEqual(r['total'], 917.57, delta=0.02)
        st2 = dict(st); st2['no_buy_by_category'] = {'Обувь': 20}
        r2 = E.calc_row({'article': 'A', 'price': 1000, 'cost': 500, 'sales': 10, 'category': 'Обувь'}, st2)
        self.assertGreater(r2['total'], r['total'])
    def test_fixed_monthly_divided_by_sales(self):
        r = E.calc_row({'article': 'A', 'price': 1000, 'cost': 500, 'sales': 10, 'fixed_cost': 100}, dict(self.ST))
        # фикс 100/мес при 10 продажах = 10/ед: parts 838+10=848, tax 60, total 908
        self.assertAlmostEqual(r['total'], 908, delta=0.011)
    def test_solver_no_buy_100(self):
        st = dict(self.ST); st['no_buy_pct'] = 100
        r = E.calc_row({'article': 'A', 'price': 1000, 'cost': 500, 'sales': 10}, st)
        self.assertEqual((r['break_even'], r['target']), (0, 0))

class TestHeaderMapping146(unittest.TestCase):
    def test_one_column_one_field(self):
        mp = E.map_header(['Код ТН ВЭД', 'Артикул', 'Бренд'])
        self.assertEqual(mp['article'], 1); self.assertEqual(mp['tnved'], 0)
        mp2 = E.map_header(['Артикул', 'Зачёркнутая цена', 'Цена'])
        self.assertEqual(mp2['old_price'], 1); self.assertEqual(mp2['price'], 2)
        mp3 = E.map_header(['Артикул', 'Весогабариты', 'Вес, кг'])
        self.assertEqual(mp3['dimensions_str'], 1); self.assertEqual(mp3['weight'], 2)
    def test_browser_fields_recognized(self):
        mp = E.map_header(['Артикул', 'Логистика Ozon, ₽/ед', 'Вес нетто, кг', 'Ozon realFBS доставка, ₽/ед'])
        self.assertEqual(mp.get('ozon_logistics'), 1)
        self.assertEqual(mp.get('net_weight'), 2)
        self.assertEqual(mp.get('ozon_realfbs_delivery'), 3)
    def test_supplier_file_still_maps(self):
        mp = E.map_header(['Бренд', 'Каталожный номер', 'Описание', 'Остаток', 'Кратность отгрузки', 'Валюта', 'Цена', 'Штрихкод', 'ТН ВЭД'])
        self.assertEqual(mp['article'], 1); self.assertEqual(mp['price'], 6); self.assertEqual(mp['tnved'], 8)

class TestRecheck147(unittest.TestCase):
    def test_parse_xlsx_without_openpyxl(self):
        import tempfile, pathlib
        tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(tmp); E.DB_PATH = pathlib.Path(tmp) / 't.db'
        conn = E.db()
        data = E._xlsx_from_rows(['Артикул', 'Цена'], [['X1', '100']], 'Лист')
        res = E.parse_file_bytes(conn, 'p.xlsx', data)
        self.assertEqual(res['total'], 1)
        self.assertEqual(res['headers'], ['Артикул', 'Цена'])
    def test_short_csv_rows_skipped(self):
        rows = E.rows_from_csv_bytes('Артикул;Бренд;Цена\nF1;B;10\nF2\n;B;5\n'.encode('utf-8'))
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[1]['article'], 'F2')

class TestUnits147(unittest.TestCase):
    def test_mm_grams_and_triple(self):
        rows = E.rows_from_csv_bytes('Артикул;Длина, мм;Вес, г;Габариты\nF1;230;850;\nF2;;;230x170x80\n'.encode('utf-8'))
        self.assertEqual(len(rows), 2)
        self.assertAlmostEqual(E.num(rows[0]['length']), 23)
        self.assertAlmostEqual(E.num(rows[0]['weight']), 0.85)
        self.assertAlmostEqual(E.num(rows[1]['length']), 230)
        self.assertAlmostEqual(E.num(rows[1]['height']), 80)

class TestRecheck148(unittest.TestCase):
    def test_num_thousands_dots(self):
        self.assertEqual(E.num('12.345.678'), 12345678)
        self.assertEqual(E.num('1 200,50'), 1200.5)
    def test_donor_dims_not_zeroed(self):
        import tempfile, pathlib
        tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(tmp); E.DB_PATH = pathlib.Path(tmp) / 't.db'
        conn = E.db()
        E.import_donors(conn, [{'article': 'D1', 'brand': 'B', 'weight': 1.5, 'length': 10, 'width': 5, 'height': 4}], 's1')
        E.import_donors(conn, [{'article': 'D1', 'brand': 'B', 'name': 'Имя'}], 's1')
        r = conn.execute("SELECT weight,length,name FROM donors WHERE article='D1'").fetchone()
        self.assertEqual(r['weight'], 1.5); self.assertEqual(r['length'], 10); self.assertEqual(r['name'], 'Имя')

class TestWbPromo149(unittest.TestCase):
    ST = {'tax_regime': 'usn_income_6', 'tax_pct': 6, 'target_margin': 20, 'pack': 18, 'transit': 30,
          'mp_scope': 'WB', 'wb': {'fulfillment': 'FBS', 'commission_pct': 15, 'acquiring_pct': 1.5,
                                   'warehouse_coeff': 1.7, 'sc_per_kg': 12, 'vol_divisor': 5000}}
    def test_wb_hand_calc(self):
        # price 1000 cost 500, объём 0.5л -> база 29, логистика 29*1.7=49.3; вес 1кг платный 1 -> СЦ 12
        # comm 150, transfer 15, pack 18, transit 30, невыкуп 0 (вне ПВЗ-периода или manual 0 -> FBS: зависит от даты)
        r = E.calc_row({'article': 'W', 'brand': 'B', 'price': 1000, 'cost': 500, 'sales': 10,
                        'weight': 1, 'length': 10, 'width': 10, 'height': 5}, dict(self.ST))
        self.assertAlmostEqual(r['commission'], 150, delta=0.011)
        self.assertGreater(r['total'], 700)
    def test_promo_price_used(self):
        st = {'commission_pct': 14, 'transfer_pct': 1.5, 'last_mile': 25, 'handover': 10, 'pack': 18,
              'transit': 30, 'tax_regime': 'usn_income_6', 'tax_pct': 6, 'target_margin': 20}
        a = E.calc_row({'article': 'A', 'price': 1000, 'cost': 500, 'sales': 10}, st)
        b = E.calc_row({'article': 'A', 'price': 1000, 'eff_price': 800, 'cost': 500, 'sales': 10}, st)
        self.assertLess(b['profit'], a['profit'])  # промо-цена ниже — прибыль меньше

class TestOzonExportParity150(unittest.TestCase):
    def test_row_fields(self):
        row, _std = E.ozon_row_meta({'article': 'A1', 'brand': 'BOSCH', 'original_article': 'ORIG-9',
            'name': 'Фильтр', 'price': 1000, 'weight': 0.5, 'length': 10, 'width': 8, 'height': 5,
            'tnved': '8421230000', 'ozon_type': 'Фильтр масляный', 'ozon_category':'Автофильтры', 'image_url': 'https://x/y.jpg', 'description': 'д' * 7000}, 1)
        self.assertEqual(row[20], 'ORIG-9')          # Партномер — оригинальный артикул
        self.assertEqual(len(row[30]), 6000)          # Аннотация обрезана по лимиту Ozon
        self.assertEqual(row[44], '')                 # ошибок нет
    def test_tnved_and_photo_are_notes(self):
        row, _std = E.ozon_row_meta({'article': 'A1', 'brand': 'B', 'name': 'N', 'price': 100,
            'weight': 0.5, 'length': 10, 'width': 8, 'height': 5}, 1)
        self.assertIn('ТН ВЭД', row[45])              # недочёт, не ошибка
        self.assertIn('фото', row[45])
        self.assertNotIn('ТН ВЭД', row[44])
    def test_tnved_format_error(self):
        row, _std = E.ozon_row_meta({'article': 'A1', 'brand': 'B', 'name': 'N', 'price': 100,
            'weight': 0.5, 'length': 10, 'width': 8, 'height': 5, 'tnved': '123'}, 1)
        self.assertIn('10 цифр', row[44])

class TestEnrichParity151(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp); E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
    def test_placeholder_category_and_donor_fields(self):
        E.import_rows(self.conn, [{'article': 'P1', 'brand': 'B', 'category': 'Разное', 'oe_numbers': 'OE1'}], 't')
        E.import_donors(self.conn, [{'article': 'P1', 'brand': 'B', 'category': 'Фильтры масляные',
                                     'barcode': '460001', 'image_url': 'https://x/1.jpg', 'multiplicity': 4}], 'd')
        res = E.enrich_full(self.conn)
        r = self.conn.execute("SELECT category,barcode,image_url,multiplicity FROM products WHERE article='P1'").fetchone()
        self.assertEqual(r['category'], 'Фильтры масляные')  # заглушка не блокирует обогащение
        self.assertEqual(r['barcode'], '460001'); self.assertEqual(r['multiplicity'], 4)
        self.assertEqual(res['filled']['barcode'], 1)
    def test_dims_artbrand_mode_no_oe_donor(self):
        E.import_rows(self.conn, [{'article': 'P1', 'brand': 'B', 'oe_numbers': 'OE2'},
                                  {'article': 'P2', 'brand': 'B', 'oe_numbers': 'OE2',
                                   'weight': 1, 'length': 10, 'width': 8, 'height': 5}], 't')
        E.enrich_full(self.conn, enrich_mode='artbrand')
        w = self.conn.execute("SELECT weight FROM products WHERE article='P1'").fetchone()['weight']
        self.assertEqual(w, 0)  # в режиме артикул+бренд OE-донор габариты не даёт
        E.enrich_full(self.conn, enrich_mode='oe')
        w = self.conn.execute("SELECT weight FROM products WHERE article='P1'").fetchone()['weight']
        self.assertEqual(w, 1)
    def test_disabled_columns_are_not_filled(self):
        E.import_rows(self.conn, [{'article': 'P', 'brand': 'B'}], 't')
        E.import_donors(self.conn, [{'article': 'P', 'brand': 'B', 'name': 'donor',
            'category': 'Filters', 'barcode': '123', 'weight': 1,
            'length': 10, 'width': 8, 'height': 5}], 'd')
        result = E.enrich_full(self.conn, enrich_cols={
            'name': False, 'category': False, 'barcode': False,
            'weight': False, 'length': False, 'width': False, 'height': False})
        row = dict(self.conn.execute("SELECT * FROM products WHERE article='P'").fetchone())
        for field in ('name', 'category', 'barcode'):
            self.assertFalse(row[field])
            self.assertEqual(result['filled'][field], 0)
        self.assertEqual(row['weight'], 0)
        self.assertEqual(result['filled']['dims'], 0)

    def test_artbrand_text_does_not_leak_from_oe(self):
        E.import_rows(self.conn, [{'article': 'P', 'brand': 'B', 'oe_numbers': 'OE1'}], 't')
        E.import_donors(self.conn, [{'article': 'OTHER', 'brand': 'B',
            'oe_numbers': 'OE1', 'name': 'OE text'}], 'd')
        E.enrich_full(self.conn, enrich_mode='artbrand')
        self.assertFalse(self.conn.execute("SELECT name FROM products").fetchone()[0])
        E.enrich_full(self.conn, enrich_mode='oe')
        self.assertEqual(self.conn.execute("SELECT name FROM products").fetchone()[0], 'OE text')

    def test_smallest_tuple_wins_over_pair(self):
        E.import_rows(self.conn, [{'article': 'P', 'brand': 'B', 'oe_numbers': 'OE1'}], 't')
        E.import_donors(self.conn, [
            {'article': 'P', 'brand': 'B', 'weight': 2, 'length': 20, 'width': 20, 'height': 20},
            {'article': 'Q', 'brand': 'B', 'oe_numbers': 'OE1',
             'weight': 1, 'length': 10, 'width': 10, 'height': 10}], 'd')
        E.enrich_full(self.conn)
        self.assertEqual(self.conn.execute("SELECT length FROM products").fetchone()[0], 10)

    def test_dimension_limits_block_and_review(self):
        E.import_rows(self.conn, [{'article': 'P', 'brand': 'B'}], 't')
        E.import_donors(self.conn, [{'article': 'P', 'brand': 'B',
            'weight': 2, 'length': 20, 'width': 20, 'height': 20}], 'd')
        result = E.enrich_full(self.conn, dimension_policy={'limits': [
            {'category': '', 'maxW': 1, 'maxL': 100, 'maxVol': 100}]})
        self.assertEqual(result['filled']['dims'], 0)
        result = E.enrich_full(self.conn, dimension_policy={'blocked': ['P|B']})
        self.assertEqual(result['filled']['dims'], 0)
        result = E.enrich_full(self.conn)
        self.assertEqual(result['dimension_reviews'][0]['after']['weight'], 2)
        self.assertEqual(result['dimension_reviews'][0]['before']['weight'], 0)

    def test_nullable_tariff_overrides_and_incremental_hash(self):
        E.import_rows(self.conn, [{'article': 'P', 'brand': 'B', 'price': 1000,
            'cost': 100, 'sales': 10, 'wb_commission': 0, 'wb_failed_cost': 0}], 't')
        row = dict(self.conn.execute('SELECT * FROM products').fetchone())
        st = {'mp_scope': 'WB', 'no_buy_pct': 50, 'wb': {'commission_pct': 20, 'failed_manual': 100}}
        result = E.calc_row(row, st)
        self.assertEqual(result['commission'], 0)
        self.assertEqual(result['returns'], 0)
        E.recalc_catalog(self.conn, st)
        self.assertEqual(E.recalc_catalog(self.conn, st)['recalculated'], 0)
        E.import_rows(self.conn, [{'article': 'P', 'brand': 'B', 'wb_commission': 5}], 't')
        self.assertEqual(E.recalc_catalog(self.conn, st)['recalculated'], 1)
        E.import_rows(self.conn, [{'article': 'P', 'brand': 'B', 'wb_commission': None}], 't')
        row = dict(self.conn.execute('SELECT * FROM products').fetchone())
        self.assertEqual(E.calc_row(row, st)['commission'], 200)
        for field in ('ym_transfer_pct', 'ym_agency_fee', 'ym_boost_pct'):
            changed = dict(row); changed[field] = 99
            self.assertNotEqual(E._eco_hash(row, st), E._eco_hash(changed, st))

    def test_hvc_depth_two_does_not_silently_truncate_large_level_one(self):
        E.import_rows(self.conn,[{'article':'TARGET','brand':'B','oe_numbers':'OE1'}],'catalog')
        donors=[{'article':f'D{i}','brand':'B','oe_numbers':'OE1'} for i in range(2001)]
        donors.extend([{'article':'BRIDGE','brand':'B','oe_numbers':'OE1 / OE2'},
                       {'article':'LEVEL2','brand':'B','oe_numbers':'OE2','name':'second level'}])
        E.import_donors(self.conn,donors,'hvc.csv')
        E.enrich_full(self.conn,enrich_mode='oe',oe_depth=2)
        self.assertEqual(self.conn.execute("SELECT name FROM products WHERE article='TARGET'").fetchone()[0],'second level')

    def test_default_hvc_import_scope_matches_browser_direct_oe_analogs(self):
        E.import_rows(self.conn,[{'article':'TARGET','brand':'B','oe_numbers':'OE1'}],'catalog')
        E.import_donors(self.conn,[
            {'article':'DIRECT','brand':'B','oe_numbers':'OE1 / OE2','name':'direct donor'},
            {'article':'SECOND','brand':'B','oe_numbers':'OE2','name':'second-level only'}], 'hvc.csv')
        E.enrich_full(self.conn,enrich_mode='oe')
        row=self.conn.execute("SELECT name,analog_list FROM products WHERE article='TARGET'").fetchone()
        self.assertEqual(row['name'],'direct donor')
        self.assertEqual(row['analog_list'],'DIRECT')

    def test_hvc_depth_two_matches_related_graph_once_without_recursive_expansion(self):
        E.import_rows(self.conn, [{'article':'TARGET','brand':'B','oe_numbers':'OE1'}], 'catalog')
        E.import_donors(self.conn, [
            {'article':'LEVEL1','brand':'B','oe_numbers':'OE1 / OE2'},
            {'article':'LEVEL2','brand':'B','oe_numbers':'OE2 / OE3','name':'second level'},
            {'article':'LEVEL3','brand':'B','oe_numbers':'OE3','applicability':'must not leak'}], 'hvc.csv')
        E.enrich_full(self.conn, enrich_mode='oe', oe_depth=2)
        row=self.conn.execute("SELECT name,applicability FROM products WHERE article='TARGET'").fetchone()
        self.assertEqual(row['name'],'second level')
        self.assertFalse(row['applicability'])

    def test_direct_oe_does_not_cross_transitive_bridge(self):
        E.import_rows(self.conn, [{'article': 'P', 'brand': 'B', 'oe_numbers': 'OE1'}], 't')
        E.import_donors(self.conn, [
            {'article': 'BRIDGE', 'brand': 'B', 'oe_numbers': 'OE1 / OE2'},
            {'article': 'REMOTE', 'brand': 'B', 'oe_numbers': 'OE2', 'name': 'remote'}], 'd')
        E.enrich_full(self.conn, enrich_mode='oe')
        self.assertFalse(self.conn.execute("SELECT name FROM products WHERE article='P'").fetchone()[0])
        E.enrich_full(self.conn, enrich_mode='oe', oe_registry=[{'oe': 'OE1', 'name': 'registry'}])
        self.assertEqual(self.conn.execute("SELECT name FROM products WHERE article='P'").fetchone()[0], 'registry')

    def test_ym_zero_commission_and_scenario(self):
        row = {'price': 1000, 'cost': 100, 'sales': 10, 'volume': 6, 'ym_placement_pct': 0}
        st = {'mp_scope': 'YM', 'ym': {'fallback_placement': 47, 'cheap_enabled': False}}
        self.assertEqual(E.calc_row(row, st)['commission'], 0)
        result = E.calc_row(row, {**st, 'scenario': {'ymCommissionPct': 10, 'boostPct': 5}})
        self.assertEqual(result['commission'], 100)
        self.assertLess(result['profit'], E.calc_row(row, st)['profit'])

    def test_enrich_full_reads_chunked_hvc_registry_and_rejects_unsealed_reference(self):
        E.import_rows(self.conn,[{'article':'P','brand':'B','oe_numbers':'OE-1'}, {'article':'P2','brand':'B','oe_numbers':'OE2'}],'catalog')
        entries=[('parts',[['Q|B',{'artikul':'Q','brand':'B','name':'HVC related part'}],['R|B',{'artikul':'R','brand':'B','name':'direct part donor'}]]),
                 ('oe',[['OE1',{'oe':'OE1','name':'HVC registry name'}]]),
                 ('byArt',[['P|B',['OE1']],['P2|B',['OE2']]]),
                 ('byOe',[['OE1',['Q|B']],['OE2',['R|B']]])]
        ref=E.hvc_reference_upload(self.conn,{'action':'begin','total':7,'groupSeparator':' / '})['token']
        part=0
        for field,items in entries:
            E.hvc_reference_upload(self.conn,{'action':'chunk','token':ref,'part':part,'field':field,'items':items});part+=1
        E.hvc_reference_upload(self.conn,{'action':'commit','token':ref})
        import json
        self.conn.execute("INSERT OR REPLACE INTO oe_registry VALUES('OE1',?)",(json.dumps({'oe':'OE1','name':'stale registry'}),))
        E.enrich_full(self.conn,enrich_mode='oe',hvc_reference_id=ref)
        self.assertEqual(self.conn.execute("SELECT name FROM products WHERE article='P'").fetchone()[0],'HVC registry name')
        self.assertEqual(self.conn.execute("SELECT name FROM products WHERE article='P2'").fetchone()[0],'direct part donor')
        self.conn.execute("UPDATE products SET name='' WHERE article='P'")
        empty=E.hvc_reference_upload(self.conn,{'action':'begin','total':0,'groupSeparator':' / '})['token']
        E.hvc_reference_upload(self.conn,{'action':'commit','token':empty})
        E.enrich_full(self.conn,enrich_mode='oe',hvc_reference_id=empty)
        self.assertEqual(self.conn.execute("SELECT name FROM products WHERE article='P'").fetchone()[0],'')
        unsafe=E.hvc_reference_upload(self.conn,{'action':'begin','total':1,'groupSeparator':' / '})['token']
        E.hvc_reference_upload(self.conn,{'action':'chunk','token':unsafe,'part':0,'field':'unsafeKeys','items':['P|B']})
        E.hvc_reference_upload(self.conn,{'action':'commit','token':unsafe})
        E.enrich_full(self.conn,enrich_mode='oe',hvc_reference_id=unsafe)
        self.assertEqual(self.conn.execute("SELECT name FROM products WHERE article='P'").fetchone()[0],'')
        oeunsafe=E.hvc_reference_upload(self.conn,{'action':'begin','total':1,'groupSeparator':' / '})['token']
        E.hvc_reference_upload(self.conn,{'action':'chunk','token':oeunsafe,'part':0,'field':'unsafeOe','items':['OE1']})
        E.hvc_reference_upload(self.conn,{'action':'commit','token':oeunsafe})
        E.enrich_full(self.conn,enrich_mode='oe',hvc_reference_id=oeunsafe)
        self.assertEqual(self.conn.execute("SELECT name FROM products WHERE article='P'").fetchone()[0],'')
        bad=E.hvc_reference_upload(self.conn,{'action':'begin','total':1,'groupSeparator':' / '})['token']
        with self.assertRaises(ValueError):E.enrich_full(self.conn,enrich_mode='oe',hvc_reference_id=bad)

    def test_sql_full_enrichment_matches_browser_direct_oe_reference(self):
        import json, pathlib, shutil, subprocess
        if not shutil.which('node'):self.skipTest('Node executes browser HVC reference')
        E.import_rows(self.conn,[{'article':'P','brand':'B','oe_numbers':'OE1'}],'catalog')
        reference={'parts':[['P|B',{'artikul':'P','brand':'B'}],['Q|B',{'artikul':'Q','brand':'B','name':'direct HVC name','weight':5,'length':50,'width':40,'height':30,'_dimensionEvidence':{'weight':5}}],['R|B',{'artikul':'R','brand':'B','name':'second-level name'}]],
                  'oe':[['OE2',{'oe':'OE2','category':'Registry two'}],['OE1',{'oe':'OE1','category':'Registry one'}]],'byArt':[['P|B',['OE2','OE1']],['Q|B',['OE2','OE1']],['R|B',['OE1']]],
                  'byOe':[['OE2',['P|B','Q|B']],['OE1',['P|B','Q|B','R|B']]],'unsafeKeys':[],'unsafeOe':[],'groupSeparator':' / '}
        rows_to_upload=sum(len(reference[k]) for k in ('parts','oe','byArt','byOe','unsafeKeys','unsafeOe'))
        ref=E.hvc_reference_upload(self.conn,{'action':'begin','total':rows_to_upload,'groupSeparator':' / '})['token'];part=0
        for field in ('parts','oe','byArt','byOe','unsafeKeys','unsafeOe'):
            items=reference[field]
            if items:E.hvc_reference_upload(self.conn,{'action':'chunk','token':ref,'part':part,'field':field,'items':items});part+=1
        E.hvc_reference_upload(self.conn,{'action':'commit','token':ref})
        E.enrich_full(self.conn,enrich_mode='oe',hvc_reference_id=ref)
        sql=dict(self.conn.execute("SELECT name,analog_list,group_articles,weight,length,width,height FROM products WHERE article='P'").fetchone())
        root=pathlib.Path(__file__).resolve().parents[2]
        fixture={'rows':[{'article':'P','brand':'B','oe_norm':'OE1','weight':0,'length':0,'width':0,'height':0}],'reference':reference,'mode':'oe','cat_mode':'artbrand'}
        browser=json.loads(subprocess.check_output(['node',str(root/'tests/hvc-reference.js')],input=json.dumps(fixture),text=True))[0]
        compared=('name','analog_list','group_articles','weight','length','width','height')
        self.assertEqual(sql,{k:browser.get(k) for k in compared})
        conflict_result=E.enrich_full(self.conn,enrich_mode='oe',cat_mode='oe',hvc_reference_id=ref)
        sql_category=self.conn.execute("SELECT category FROM products WHERE article='P'").fetchone()[0]
        fixture['cat_mode']='oe'
        browser_conflict=json.loads(subprocess.check_output(['node',str(root/'tests/hvc-reference.js')],input=json.dumps(fixture),text=True))[0]
        self.assertEqual(sql_category or '',browser_conflict.get('category') or '')
        self.assertGreater(conflict_result['conflicts']['category'],0)
        reference['parts'][0][1].update(category='Pair category',tnved='222')
        ref=E.hvc_reference_upload(self.conn,{'action':'begin','total':rows_to_upload,'groupSeparator':' / '})['token'];part=0
        for field in ('parts','oe','byArt','byOe','unsafeKeys','unsafeOe'):
            items=reference[field]
            if items:E.hvc_reference_upload(self.conn,{'action':'chunk','token':ref,'part':part,'field':field,'items':items});part+=1
        E.hvc_reference_upload(self.conn,{'action':'commit','token':ref})
        E.enrich_full(self.conn,enrich_mode='oe',cat_mode='auto',hvc_reference_id=ref)
        fixture['reference']=reference;fixture['cat_mode']='auto';fixture['rows'][0]['category']='';fixture['rows'][0]['tnved']=''
        browser_auto=json.loads(subprocess.check_output(['node',str(root/'tests/hvc-reference.js')],input=json.dumps(fixture),text=True))[0]
        row_auto=self.conn.execute("SELECT category,tnved FROM products WHERE article='P'").fetchone()
        self.assertEqual((row_auto['category'],row_auto['tnved']),(browser_auto.get('category'),browser_auto.get('tnved')))
        self.assertEqual(tuple(row_auto),('Pair category','222'))
        evidence={'weight':1,'length':10,'width':8,'height':5,'file':'hvc.csv','identity':'Q|B','oeCodes':['OE2','OE1']}
        reference['parts'][1][1]['_dimensionEvidence']=evidence
        reference['parts'][2][1]['_dimensionEvidence']={**evidence,'identity':'R|B','oeCodes':['OE1']}
        ref=E.hvc_reference_upload(self.conn,{'action':'begin','total':rows_to_upload,'groupSeparator':' / '})['token'];part=0
        for field in ('parts','oe','byArt','byOe','unsafeKeys','unsafeOe'):
            items=reference[field]
            if items:E.hvc_reference_upload(self.conn,{'action':'chunk','token':ref,'part':part,'field':field,'items':items});part+=1
        E.hvc_reference_upload(self.conn,{'action':'commit','token':ref})
        E.enrich_full(self.conn,enrich_mode='oe',hvc_reference_id=ref)
        sqlrow=dict(self.conn.execute("SELECT weight,length,width,height,dimension_review FROM products WHERE article='P'").fetchone())
        fixture['reference']=reference;fixture['rows'][0].update(name='direct HVC name',analog_list='Q',group_articles='P / Q')
        browser=json.loads(subprocess.check_output(['node',str(root/'tests/hvc-reference.js')],input=json.dumps(fixture),text=True))[0]
        self.assertEqual(tuple(sqlrow[k] for k in ('weight','length','width','height')),
                         tuple(browser[k] for k in ('weight','length','width','height')))
        review=json.loads(sqlrow['dimension_review'])
        self.assertEqual({k:review.get(k) for k in ('oe','source','before','after')},
                         {k:browser['_dimensionOeReview'].get(k) for k in ('oe','source','before','after')})
        self.assertEqual(review['oe'],'OE2')
        E.enrich_full(self.conn,enrich_mode='oe',hvc_reference_id=ref)
        repeated=dict(self.conn.execute("SELECT weight,length,width,height,dimension_review FROM products WHERE article='P'").fetchone())
        self.assertEqual(json.loads(repeated['dimension_review']),review)
        self.assertEqual(tuple(repeated[k] for k in ('weight','length','width','height')),
                         tuple(sqlrow[k] for k in ('weight','length','width','height')))
        fixture['rows'][0].update({k:browser[k] for k in ('weight','length','width','height')})
        fixture['rows'][0]['_dimensionOeReview']=browser['_dimensionOeReview']
        browser_repeat=json.loads(subprocess.check_output(['node',str(root/'tests/hvc-reference.js')],input=json.dumps(fixture),text=True))[0]
        self.assertEqual(browser_repeat['_dimensionOeReview'],browser['_dimensionOeReview'])

    def test_sql_identity_quarantine_matches_browser_hvc(self):
        import json, pathlib, shutil, subprocess
        if not shutil.which('node'):self.skipTest('Node executes browser HVC reference')
        E.import_rows(self.conn,[{'article':'P','brand':'B','oe_numbers':'OE1'}],'catalog')
        E.import_donors(self.conn,[{'article':'Q','brand':'B','oe_numbers':'OE1','name':'must not leak'}],'hvc.csv')
        reference={'parts':[['P|B',{'artikul':'P','brand':'B'}],['Q|B',{'artikul':'Q','brand':'B','name':'must not leak'}]],
                   'oe':[],'byArt':[['P|B',['OE1']]],'byOe':[['OE1',['P|B','Q|B']]],
                   'unsafeKeys':['P|B'],'unsafeOe':['OE1'],'groupSeparator':' / '}
        entries=sum(len(reference[k]) for k in ('parts','oe','byArt','byOe','unsafeKeys','unsafeOe'))
        ref=E.hvc_reference_upload(self.conn,{'action':'begin','total':entries,'groupSeparator':' / '})['token'];part=0
        for field in ('parts','oe','byArt','byOe','unsafeKeys','unsafeOe'):
            items=reference[field]
            if items:E.hvc_reference_upload(self.conn,{'action':'chunk','token':ref,'part':part,'field':field,'items':items});part+=1
        E.hvc_reference_upload(self.conn,{'action':'commit','token':ref})
        E.enrich_full(self.conn,enrich_mode='oe',hvc_reference_id=ref)
        sql=dict(self.conn.execute("SELECT name,analog_list,group_articles FROM products WHERE article='P'").fetchone())
        root=pathlib.Path(__file__).resolve().parents[2]
        fixture={'rows':[{'article':'P','brand':'B','oe_norm':'OE1','name':''}],'reference':reference,'mode':'oe','cat_mode':'artbrand'}
        browser=json.loads(subprocess.check_output(['node',str(root/'tests/hvc-reference.js')],input=json.dumps(fixture),text=True))[0]
        self.assertEqual(sql,{k:(browser.get(k) or '') for k in ('name','analog_list','group_articles')})
        self.assertEqual(sql['name'],'')

    def test_hvc_enrichment_is_published_to_canonical_catalog_revision(self):
        initial=E.app_catalog_state(self.conn,'begin',{'base':'','total':1,'metadata':{}})['token']
        E.app_catalog_state(self.conn,'chunk',{'token':initial,'part':0,'chunk':{'rows':[{'article':'P','brand':'B','oe_numbers':'OE1','name':'','weight':0,'length':0,'width':0,'height':0}]}})
        committed=E.app_catalog_state(self.conn,'commit',{'token':initial})
        E.import_rows(self.conn,[{'article':'P','brand':'B','oe_numbers':'OE1'}],'catalog')
        E.import_donors(self.conn,[{'article':'Q','brand':'B','oe_numbers':'OE1','name':'HVC name','weight':1,'length':10,'width':8,'height':5}],'hvc.csv')
        self.conn.execute('INSERT OR REPLACE INTO app_catalog_normalized VALUES(1,?)',(committed['revision'],))
        hvc={'parts':[['P|B',{'artikul':'P','brand':'B'}],['Q|B',{'artikul':'Q','brand':'B','name':'HVC name','weight':1,'length':10,'width':8,'height':5,'_dimensionEvidence':{'weight':1,'length':10,'width':8,'height':5,'identity':'Q|B','oeCodes':['OE1']}}]],'oe':[],'byArt':[['P|B',['OE1']]],'byOe':[['OE1',['P|B','Q|B']]],'unsafeKeys':[],'unsafeOe':[],'groupSeparator':' / '}
        total=sum(len(hvc[k]) for k in ('parts','oe','byArt','byOe','unsafeKeys','unsafeOe'))
        ref=E.hvc_reference_upload(self.conn,{'action':'begin','total':total,'groupSeparator':' / '})['token'];part=0
        for field in ('parts','oe','byArt','byOe','unsafeKeys','unsafeOe'):
            if hvc[field]:E.hvc_reference_upload(self.conn,{'action':'chunk','token':ref,'part':part,'field':field,'items':hvc[field]});part+=1
        E.hvc_reference_upload(self.conn,{'action':'commit','token':ref})
        E.enrich_full(self.conn,enrich_mode='oe',hvc_reference_id=ref)
        published=E._app_catalog_publish_enrichment(self.conn,committed['revision'])
        page=E.app_catalog_state(self.conn,'read',{'part':0,'revision':published['revision']})['chunk']['rows'][0]
        self.assertEqual((page['name'],page['analog_list']),('HVC name','Q'))
        self.assertEqual((page['weight'],page['length'],page['width'],page['height']),(1,10,8,5))
        self.assertIn('сверьте упаковку',page['_dimensionOeReview']['source'])
        self.assertEqual(page['_sources']['name']['file'],'Каталог V (OE): аналоги по OE')
        self.assertIn('нужна проверка',page['_sources']['weight']['file'])
        self.assertEqual(E.app_catalog_state(self.conn,'read',{'part':0})['revision'],published['revision'])
        self.assertEqual(self.conn.execute('SELECT revision FROM app_catalog_normalized WHERE id=1').fetchone()[0],published['revision'])
        snap=E.make_snapshot(self.conn,'HVC import/enrichment round-trip')
        self.conn.close();self.conn=E.db()
        reloaded=E.app_catalog_state(self.conn,'read',{'part':0})['chunk']['rows'][0]
        self.assertEqual(reloaded['name'],'HVC name')
        self.assertEqual(E.app_catalog_state(self.conn,'read',{'part':0})['revision'],published['revision'])
        self.assertEqual(self.conn.execute('SELECT total FROM snapshots WHERE id=?',(snap['snapshot_id'],)).fetchone()[0],1)
        with self.assertRaises(ValueError):E._app_catalog_publish_enrichment(self.conn,committed['revision'])
        self.assertEqual(E.app_catalog_state(self.conn,'read',{'part':0})['revision'],published['revision'])

    def test_large_hvc_hub_matches_browser_group_omission_and_direct_donors(self):
        import json, pathlib, shutil, subprocess
        if not shutil.which('node'):self.skipTest('Node executes browser HVC reference')
        E.import_rows(self.conn,[{'article':'P','brand':'B','oe_numbers':'OE1'}],'catalog')
        keys=['P|B']+[f'Q{i}|B' for i in range(2000)]
        parts=[[key,{'artikul':key.split('|')[0],'brand':'B',**({'name':'first direct donor'} if i==1 else {})}] for i,key in enumerate(keys)]
        reference={'parts':parts,'oe':[],'byArt':[['P|B',['OE1']]],'byOe':[['OE1',keys]],'unsafeKeys':[],'unsafeOe':[],'groupSeparator':' / '}
        total=len(parts)+2
        ref=E.hvc_reference_upload(self.conn,{'action':'begin','total':total,'groupSeparator':' / '})['token']
        E.hvc_reference_upload(self.conn,{'action':'chunk','token':ref,'part':0,'field':'parts','items':parts})
        E.hvc_reference_upload(self.conn,{'action':'chunk','token':ref,'part':1,'field':'byArt','items':reference['byArt']})
        E.hvc_reference_upload(self.conn,{'action':'chunk','token':ref,'part':2,'field':'byOe','items':reference['byOe']})
        E.hvc_reference_upload(self.conn,{'action':'commit','token':ref})
        E.enrich_full(self.conn,enrich_mode='oe',hvc_reference_id=ref)
        sql=dict(self.conn.execute("SELECT name,analog_list,group_articles FROM products WHERE article='P'").fetchone())
        root=pathlib.Path(__file__).resolve().parents[2]
        fixture={'rows':[{'article':'P','brand':'B','oe_norm':'OE1','name':'','weight':0,'length':0,'width':0,'height':0}],
                 'reference':reference,'mode':'oe','cat_mode':'artbrand'}
        browser=json.loads(subprocess.check_output(['node',str(root/'tests/hvc-reference.js')],input=json.dumps(fixture),text=True))[0]
        self.assertEqual(sql,{k:browser.get(k) for k in ('name','analog_list','group_articles')})
        self.assertEqual(sql['group_articles'],'P')
        self.assertEqual(sql['name'],'first direct donor')

    def test_auto_category_and_tnved_prefer_browser_oe_pass_before_pair_fallback(self):
        E.import_rows(self.conn,[{'article':'P','brand':'B','oe_numbers':'OE1'}],'catalog')
        E.import_donors(self.conn,[{'article':'P','brand':'B','category':'Pair category','tnved':'222'}],'pair.csv')
        ref=E.hvc_reference_upload(self.conn,{'action':'begin','total':4,'groupSeparator':' / '})['token']
        chunks=[('parts',[['Q|B',{'artikul':'Q','brand':'B','category':'OE category','tnved':'999'}]]),
                ('oe',[['OE1',{'oe':'OE1','category':'OE category','tnved':'111'}]]),
                ('byArt',[['P|B',['OE1']]]),('byOe',[['OE1',['Q|B']]])]
        for i,(field,items) in enumerate(chunks):E.hvc_reference_upload(self.conn,{'action':'chunk','token':ref,'part':i,'field':field,'items':items})
        E.hvc_reference_upload(self.conn,{'action':'commit','token':ref})
        E.enrich_full(self.conn,cat_mode='auto',enrich_mode='oe',hvc_reference_id=ref)
        row=self.conn.execute("SELECT category,tnved FROM products WHERE article='P'").fetchone()
        self.assertEqual(tuple(row),('OE category','111'))

    def test_oe_registry_persists_and_explicit_empty_replaces(self):
        E.import_rows(self.conn, [{'article': 'P', 'brand': 'B', 'oe_numbers': 'OE1'}], 't')
        E.enrich_full(self.conn, oe_registry=[{'oe': 'OE1', 'name': 'registry'}])
        self.conn.execute("UPDATE products SET name='' WHERE article='P'")
        E.enrich_full(self.conn)
        self.assertEqual(self.conn.execute("SELECT name FROM products").fetchone()[0], 'registry')
        self.conn.execute("UPDATE products SET name='' WHERE article='P'")
        E.enrich_full(self.conn, oe_registry=[])
        self.assertFalse(self.conn.execute("SELECT name FROM products").fetchone()[0])

    def test_group_is_not_limited_to_40_analogs(self):
        E.import_rows(self.conn, [{'article': 'P', 'brand': 'B', 'oe_numbers': 'OE1'}], 't')
        E.import_donors(self.conn, [{'article': 'D' + str(i), 'brand': 'B', 'oe_numbers': 'OE1'} for i in range(55)], 'd')
        E.enrich_full(self.conn)
        row = self.conn.execute('SELECT analog_list,group_articles FROM products').fetchone()
        self.assertEqual(len(row['analog_list'].split(', ')), 40)
        self.assertEqual(len(row['group_articles'].split(' / ')), 56)

    def test_whatif_is_read_only_and_uses_matched_rows(self):
        E.import_rows(self.conn, [
            {'article': 'P', 'brand': 'B', 'price': 1000, 'cost': 100, 'sales': 10, 'category': 'C'},
            {'article': 'X', 'brand': 'B', 'price': 1000, 'excluded': 1},
            {'article': 'BLOCKED', 'brand': 'B', 'price': 1000, 'dimension_context': {'blocked': True}}], 't')
        st = {'mp_scope': 'AVITO', 'avito': {'commission_pct': 6}, 'tax_regime': 'custom', 'tax_pct': 0}
        E.recalc_catalog(self.conn, st)
        before = [tuple(r) for r in self.conn.execute('SELECT * FROM eco_results')]
        products = [tuple(r) for r in self.conn.execute('SELECT * FROM products')]
        result = E.whatif_catalog(self.conn, st, st, {'boostPct': 10})
        self.assertEqual(result['included'], 1)
        self.assertEqual(result['skipped'], 1)
        self.assertEqual(result['delta'], -100)
        self.assertEqual(result['byCat']['C']['scen'] - result['byCat']['C']['base'], -100)
        self.assertEqual(before, [tuple(r) for r in self.conn.execute('SELECT * FROM eco_results')])
        self.assertEqual(products, [tuple(r) for r in self.conn.execute('SELECT * FROM products')])

    def test_standard_dims_are_temporary_and_conflicts_rejected(self):
        st = {'calc_std_dims': True, 'std_dims': [
            {'c': 'Filter', 'l': 10, 'w': 8, 'h': 5, 'wt': 1},
            {'c': 'Other', 'l': 20, 'w': 20, 'h': 20, 'wt': 2}]}
        row = {'article': 'P', 'brand': 'B', 'category_type': 'Filter', 'name': '', 'category': '',
               'length': 0, 'width': 0, 'height': 0, 'weight': 0}
        before = dict(row)
        calculated = E._calculation_dimensions(row, st)
        self.assertEqual(calculated['length'], 10)
        self.assertEqual(calculated['volume'], .4)
        self.assertEqual(row, before)
        # Browser rejects conflicts across kind/name/category, not just duplicates.
        row['name'] = 'Other'
        self.assertEqual(E._calculation_dimensions(row, st)['length'], 0)
        row['name'] = ''
        row['dimension_context'] = '{"blocked":true}'
        self.assertEqual(E._calculation_dimensions(row, st)['weight'], 0)

    def test_ozon_standard_dims_asset_priority_and_duplicates(self):
        ozon = E._asset('ozon_std_dims.json')
        legacy = E._asset('std_dims.json')
        self.assertEqual(len(ozon), 869)
        self.assertEqual(len(legacy), 1789)
        self.assertEqual(len({d['id'] for d in ozon}), 869)
        first = ozon[0]
        self.assertEqual((first['l'], first['w'], first['h'], first['wt']), (100, 95, 85, 178.3))
        self.assertTrue(first['estimated'])

        # Без ozon_type старое одноимённое значение сохраняет приоритет.
        old = E._std_match({'name': 'Маховик одномассовый'})
        self.assertEqual(old['weight'], 7)
        self.assertFalse(old['estimated'])
        # Точный тип Ozon осознанно выбирает новую строку CSV.
        direct = E._std_match({'ozon_type': 'Маховик одномассовый', 'name': 'Маховик одномассовый'})
        self.assertEqual(direct['reference_id'], 'AP-0018')
        self.assertEqual(direct['weight'], 9.38)
        self.assertTrue(direct['estimated'])
        # Конфликт не получает fallback; точная справочная категория его разрешает.
        self.assertIsNone(E._std_match({'ozon_type': 'Хомут выхлопной системы',
                                        'category_type': 'Маховик одномассовый'}))
        clamp = E._std_match({'ozon_type': 'Хомут выхлопной системы',
                              'category': 'Впуск, турбонаддув и выпуск'})
        self.assertEqual(clamp['reference_id'], 'AP-0138')
        self.assertEqual(clamp['weight'], .53)
        # Одинаковые числа не скрывают второй AP-ID и его категорию.
        duplicate = E._std_match({'ozon_type': 'Маховик двухмассовый'})
        self.assertEqual(duplicate['reference_id'], 'AP-0019, AP-0224')
        self.assertIn('Сцепление', duplicate['reference_category'])

    def test_ozon_standard_dims_calc_and_export_provenance(self):
        row = {'ozon_type': 'Маховик одномассовый', 'name': 'Маховик одномассовый',
               'length': 0, 'width': 0, 'height': 0, 'weight': 12}
        before = dict(row)
        calculated = E._calculation_dimensions(row, {'calc_std_dims': True})
        self.assertEqual((calculated['length'], calculated['width'], calculated['height'], calculated['weight']),
                         (35, 35, 8, 12))
        self.assertEqual(calculated['volume'], 9.8)
        self.assertEqual(row, before, 'временный расчёт изменил исходную строку')

        product = {'article': 'A-18', 'name': 'Маховик одномассовый', 'brand': 'B',
                   'price': 1000, 'ozon_type': 'Маховик одномассовый',
                   'length': 0, 'width': 0, 'height': 0, 'weight': 0}
        exported, marks = E.ozon_row_meta(product, 1)
        self.assertEqual(exported[12], 9380)
        self.assertEqual((exported[13], exported[14], exported[15]), (350, 80, 350))
        self.assertEqual(marks, {12, 13, 14, 15})
        self.assertIn('СТАНДАРТ (не измерено) · при выгрузке:', exported[-1])
        self.assertIn('AP-0018', exported[-1])
        self.assertIn('ОЦЕНКА (не измерено)', exported[-1])

    def test_price_sales_scenario_does_not_change_inputs(self):
        E.import_rows(self.conn, [{'article': 'P', 'brand': 'B', 'price': 1000,
                                  'cost': 100, 'sales': 10}], 't')
        st = {'mp_scope': 'AVITO', 'tax_regime': 'custom', 'tax_pct': 0,
              'avito': {'commission_pct': 0, 'logistics': 0}, 'pack': 0}
        result = E.whatif_catalog(self.conn, st, st, scenario_inputs=[
            {'article': 'P', 'brand': 'B', 'price': 1200, 'eff_price': 1200, 'sales': 20}])
        self.assertEqual(result['delta'], 200)
        row = self.conn.execute('SELECT price,sales FROM products').fetchone()
        self.assertEqual(tuple(row), (1000, 10))

    def test_expense_detail_is_persisted_with_result(self):
        import json
        E.import_rows(self.conn, [{'article': 'P', 'brand': 'B', 'price': 1000,
                                  'cost': 100, 'sales': 3}], 't')
        st = {'mp_scope': 'AVITO', 'tax_regime': 'custom', 'tax_pct': 0,
              'avito': {'commission_pct': 6, 'listing_fee': 2}, 'pack': 10}
        E.recalc_catalog(self.conn, st)
        row = self.conn.execute('SELECT profit,fields_json FROM eco_results').fetchone()
        fields = json.loads(row['fields_json'])
        self.assertEqual(fields['commission'], 60)
        self.assertEqual(fields['packaging'], 10)
        self.assertEqual(fields['listing'], 2)
        self.assertEqual(fields['mRevenue'], 3000)
        self.assertEqual(fields['mCommission'], 180)
        self.assertEqual(fields['mNetProfit'], row['profit'] * 3)
        self.assertEqual(fields['costPerUnit'] + row['profit'], 1000)

    def test_hvc_snapshot_roundtrip_and_sources(self):
        import json
        E.import_rows(self.conn, [{'article':'P','brand':'B','oe_numbers':'OE1',
            'dimension_context':{'oeNorm':'OE1'}}], 't')
        reference = {'parts':[['P|B',{'artikul':'P','brand':'B','name':'pair',
            '_dimensionEvidence':{'weight':1,'length':10,'width':10,'height':10}}]],
            'oe':[['OE1',{'name':'registry'}]], 'byArt':[['P|B',['OE1']]], 'byOe':[['OE1',['P|B']]]}
        first = E.enrich_hvc(self.conn, reference)
        self.assertEqual(first['rows'][0]['name'], 'registry')
        row = dict(self.conn.execute('SELECT * FROM products').fetchone())
        self.assertEqual(row['weight'], 1)
        self.assertEqual(json.loads(row['dimension_context'])['sources']['name']['file'], 'Каталог V (OE): OE-реестр')
        review = json.loads(row['dimension_review'])
        self.assertEqual(review['before']['weight'], 0)
        # A second call uses the persisted graph and preserves the original review.
        E.enrich_hvc(self.conn)
        self.assertEqual(json.loads(self.conn.execute('SELECT dimension_review FROM products').fetchone()[0]), review)

    def test_wb_billable_from_volume(self):
        st = {'tax_regime': 'usn_income_6', 'tax_pct': 6, 'pack': 0, 'transit': 0,
              'wb': {'fulfillment': 'FBS', 'commission_pct': 0, 'acquiring_pct': 0, 'sc_per_kg': 10, 'vol_divisor': 5000},
              '_volume': 2.5, '_weight': 0, '_dims': (0, 0, 0)}
        u = E.wb_unit(1000, 0, st)
        # платный вес из объёма: 2.5л*1000/5000=0.5кг -> СЦ 5р; логистика 67*1.7=113.9; tax 60
        self.assertAlmostEqual(u['total'], 178.9, delta=0.011)

class TestOeMatch152(unittest.TestCase):
    def setUp(self):
        import tempfile, pathlib
        self.tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(self.tmp); E.DB_PATH = pathlib.Path(self.tmp) / 't.db'
        self.conn = E.db()
    def test_enrich_import_oe_unique(self):
        E.import_file_bytes(self.conn, 'price.csv', 'Артикул;Бренд;Цена;OE номера\nF100;BOSCH;700;OE777\n'.encode('utf-8'))
        res = E.import_file_bytes(self.conn, 'cross.csv',
            'Артикул;Бренд;Название;OE номера\nX999;MAHLE;Фильтр масляный;OE777\n'.encode('utf-8'), enrich_only=True)
        self.assertEqual(res['oe_matched'], 1)
        rows = self.conn.execute('SELECT article,name FROM products').fetchall()
        self.assertEqual(len(rows), 1)  # карточка одна — прайсовая
        self.assertEqual(rows[0]['article'], 'F100')
        self.assertEqual(rows[0]['name'], 'Фильтр масляный')
    def test_enrich_oe_applicability(self):
        E.import_rows(self.conn, [{'article': 'A1', 'brand': 'B', 'oe_numbers': 'OE5'},
                                  {'article': 'A2', 'brand': 'B', 'oe_numbers': 'OE5', 'applicability': 'VW Golf'}], 't')
        res = E.enrich_oe(self.conn)
        self.assertEqual(res['filled']['applicability'], 1)

class TestVisible153(unittest.TestCase):
    def test_hidden_sku_not_exported(self):
        import tempfile, pathlib
        tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(tmp); E.DB_PATH = pathlib.Path(tmp) / 't.db'
        conn = E.db()
        E.import_rows(conn, [{'article': 'V1', 'brand': 'B', 'name': 'Видимый', 'price': 100, 'visible': 1},
                             {'article': 'V2', 'brand': 'B', 'name': 'Скрытый', 'price': 100, 'visible': 0}], 't')
        rows, _y = E._ozon_rows_data(conn)
        arts = [r[1] for r in rows]
        self.assertEqual(arts, ['V1'])

class TestExcluded153(unittest.TestCase):
    def test_excluded_not_calculated_not_exported(self):
        import tempfile, pathlib
        tmp = tempfile.mkdtemp()
        E.DATA = pathlib.Path(tmp); E.DB_PATH = pathlib.Path(tmp) / 't.db'
        conn = E.db()
        E.import_rows(conn, [{'article': 'E1', 'brand': 'B', 'price': 1000, 'cost': 500, 'sales': 10, 'excluded': 1},
                             {'article': 'E2', 'brand': 'B', 'price': 1000, 'cost': 500, 'sales': 10}], 't')
        E.recalc_catalog(conn, {'commission_pct': 14, 'tax_regime': 'usn_income_6', 'tax_pct': 6})
        arts = [r['article'] for r in conn.execute('SELECT article FROM eco_results')]
        self.assertEqual(arts, ['E2'])
        rows, _y = E._ozon_rows_data(conn)
        self.assertEqual([r[1] for r in rows], ['E2'])

class TestAllMarketplaces155(unittest.TestCase):
    BASE = {'tax_regime': 'usn_income_6', 'tax_pct': 6, 'target_margin': 20, 'pack': 18, 'transit': 30}
    def test_mm_hand_calc(self):
        st = dict(self.BASE, mp_scope='MM', mm={'fulfillment': 'FBS', 'commission_pct': 12, 'acquiring_pct': 1.5,
                                                'fbs_logistics': 50, 'sc_per_kg': 0, 'failed_manual': -1})
        r = E.calc_row({'article': 'M', 'price': 1000, 'cost': 500, 'sales': 10, 'weight': 1}, st)
        # comm 120 + transfer 15 + logistics 50 + pack 18 + transit 30 + cost 500 = 733; tax 60 -> 793
        self.assertAlmostEqual(r['total'], 793, delta=0.011)
    def test_avito_min_commission(self):
        st = dict(self.BASE, mp_scope='AVITO', avito={'commission_pct': 6, 'pro_min_enabled': True, 'failed_manual': -1})
        r = E.calc_row({'article': 'A', 'price': 10, 'cost': 5, 'sales': 10}, st)
        self.assertAlmostEqual(r['commission'], 1, delta=0.011)  # минимум 1 ₽ профи
    def test_ym_cheap_and_normal(self):
        st = dict(self.BASE, mp_scope='YM', ym={'fulfillment': 'FBS', 'cheap_enabled': True, 'processing_manual': -1,
                                                'failed_manual': -1, 'sc_per_kg': 0, 'payout_pct': 2.8})
        cheap = E.calc_row({'article': 'Y', 'price': 200, 'cost': 100, 'sales': 10,
                            'weight': 0.5, 'length': 10, 'width': 10, 'height': 10}, st)
        # спецтариф: special 84 (42%), placement 0, middle/lastMile 0, processing 25, pack 18, transit 30,
        # transfer 5.6, agency .12, failed=(0+15)=15*rate0=0; parts=100+84+25+18+30+5.6+.12=262.72>price -> profit<0 ok
        self.assertLess(cheap['profit'], 0)
        normal = E.calc_row({'article': 'Y', 'price': 1000, 'cost': 500, 'sales': 10,
                             'weight': 0.5, 'length': 10, 'width': 10, 'height': 10, 'ym_placement_pct': 20}, st)
        # placement 200, middle 92 (1л), lastMile 50, transfer 28, agency .12, processing 25, pack 18, transit 30
        # parts=500+200+92+50+28+.12+25+18+30=943.12; tax 60 -> total 1003.12
        self.assertAlmostEqual(normal['total'], 1003.12, delta=0.02)

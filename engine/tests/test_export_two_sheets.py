"""Двухлистовая выгрузка каталога (v12.9.204).

Лист «Товары» — все выбранные колонки профиля как есть; лист «Юнит-экономика» —
короткая расчётная схема из 15 колонок: артикул, бренд и название ссылками на
первый лист, шесть входов числами (их и правят в файле), результат — формулами
этого же листа.

Главный инвариант: сумма входов ровно равна «цена минус ЧП» расчёта, поэтому
исходный ЧП файла совпадает с приложением до копейки, а после правки любого
входа Excel пересчитывает ту же формулу — второй, «правильной» арифметики нет.
"""
import io
import json
import pathlib
import re
import sys
import unittest
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import uc_engine as U

COLUMNS = [['article', 'Артикул'], ['brand', 'Бренд'], ['name', 'Название'], ['effPrice', 'Цена продажи, ₽']]


def _cells_by_sheet(blob):
    """{имя листа: [(адрес, формула|None, значение|None)]}."""
    out = {}
    with zipfile.ZipFile(io.BytesIO(blob)) as archive:
        workbook = archive.read('xl/workbook.xml').decode('utf-8')
        titles = re.findall(r'<\w*:?sheet name="([^"]+)"', workbook)
        strings = []
        if 'xl/sharedStrings.xml' in archive.namelist():
            shared = archive.read('xl/sharedStrings.xml').decode('utf-8')
            strings = re.findall(r'<\w*:?t[^>]*>(.*?)</\w*:?t>', shared, re.S)
        for i, title in enumerate(titles, 1):
            xml = archive.read(f'xl/worksheets/sheet{i}.xml').decode('utf-8')
            cells = []
            for attrs, body in re.findall(r'<\w*:?c ([^>]*?)(?:/>|>(.*?)</\w*:?c>)', xml, re.S):
                ref = re.search(r'r="([A-Z]+\d+)"', attrs).group(1)
                formula = re.search(r'<\w*:?f[^>]*>(.*?)</\w*:?f>', body, re.S)
                inline = re.search(r'<\w*:?is>.*?<\w*:?t[^>]*>(.*?)</\w*:?t>', body, re.S)
                value = re.search(r'<\w*:?v>(.*?)</\w*:?v>', body, re.S)
                raw = value.group(1) if value else None
                if inline is not None:
                    raw = inline.group(1)
                elif raw is not None and 't="s"' in attrs:
                    raw = strings[int(raw)]
                cells.append((ref, formula.group(1) if formula else None, raw))
            out[title] = (xml, cells)
    return out


def _column(cells, header):
    """Адреса и значения колонки с заголовком `header`, по порядку строк."""
    letter = None
    for ref, _f, value in cells:
        if re.match(r'[A-Z]+1$', ref) and value == header:
            letter = re.match(r'[A-Z]+', ref).group()
    assert letter, f'нет колонки «{header}»'
    return [(ref, f, v) for ref, f, v in cells
            if re.match(letter + r'\d+$', ref) and ref != letter + '1']


def _headers(cells):
    return [v for ref, _f, v in cells if re.match(r'[A-Z]+1$', ref)]


def _row(**kw):
    base = dict(article='A-1', brand='PATRON', name='Первый', effPrice=2000.0, profit=417.0,
                cost=900.0, multUsed=1.0, commission=360.0, logistics=120.0, lastMile=80.0,
                scDelivery=0.0, tax=120.0, break_even=1500.0)
    base.update(kw)
    return base


class ExportTwoSheetsTests(unittest.TestCase):
    def render(self, rows, columns=None):
        """Собирает книгу так же, как export_catalog_xlsx_bytes для двух листов."""
        columns = columns or COLUMNS
        meta = [dict(key=k, group='in', width=14,
                     format='@' if k in ('article', 'brand', 'name') else '#,##0.00')
                for k, _n in columns]
        indices = list(range(len(columns)))
        book = [
            {'name': U.PRODUCT_SHEET, 'indices': indices,
             'headers': [columns[i][1] for i in indices],
             'rows': [[r.get(columns[i][0]) for i in indices] for r in rows],
             'formulas': {}},
        ]
        product_keys = {columns[i][0] for i in indices}
        keep = {ci for ci, k in {0: 'article', 1: 'brand', 2: 'name'}.items() if k in product_keys}
        forms = {}
        for ri in range(len(rows)):
            for ci, f in enumerate(U.econ_formulas(ri)):
                if f and (ci > 2 or ci in keep):
                    forms[(ri, ci)] = f
        book.append({'name': U.ECON_SHEET, 'indices': list(range(len(U.ECON_COLUMNS))),
                     'headers': [c[1] for c in U.ECON_COLUMNS],
                     'rows': [U.econ_row(r) for r in rows], 'formulas': forms})
        econ_meta = [dict(key=c[0], group='calc', width=18 if c[2] == '@' else 14, format=c[2])
                     for c in U.ECON_COLUMNS]
        econ_indices = list(range(len(columns), len(columns) + len(U.ECON_COLUMNS)))
        return U._xlsx_workbook(
            book, meta + econ_meta, False,
            sheet_meta=[(econ_indices, econ_indices) if b['name'] == U.ECON_SHEET
                        else (b['indices'], b['indices']) for b in book])

    def test_two_sheets_with_short_unit_economics(self):
        book = _cells_by_sheet(self.render([_row()]))
        self.assertEqual(list(book), ['Товары', 'Юнит-экономика'])
        product_xml, product_cells = book['Товары']
        self.assertIn('Цена продажи, ₽', product_xml, 'лист 1 — все выбранные колонки как есть')
        headers = _headers(book['Юнит-экономика'][1])
        self.assertEqual(headers, [c[1] for c in U.ECON_COLUMNS], 'короткая схема без лишних колонок')
        self.assertEqual(len(headers), 15)

    def test_article_and_brand_are_links_to_products(self):
        cells = {ref: (f, v) for ref, f, v in
                 _cells_by_sheet(self.render([_row(), _row(article='A-2', name='Второй')]))['Юнит-экономика'][1]}
        # В XLSX формула хранится без ведущего «=».
        self.assertEqual(cells['A2'][0], "'Товары'!A2")
        self.assertEqual(cells['B2'][0], "'Товары'!B2")
        self.assertEqual(cells['C3'][0], "'Товары'!C3")
        # Кэш значений остаётся, чтобы файл читался и без пересчёта Excel.
        self.assertEqual(cells['A2'][1], 'A-1')
        self.assertEqual(cells['A3'][1], 'A-2')

    def test_inputs_are_editable_numbers_and_balance_to_price(self):
        econ = _cells_by_sheet(self.render([_row()]))['Юнит-экономика'][1]
        total = 0.0
        for header in ('Цена продажи, ₽', 'Себестоимость, ₽', 'Комиссия площадки, ₽',
                       'Логистика, ₽/ед.', 'Прочие расходы, ₽/ед.', 'Налог, ₽/ед.'):
            ref, formula, value = _column(econ, header)[0]
            self.assertIsNone(formula, f'{header}: вход должен быть числом, а не формулой')
            self.assertIsNotNone(value, f'{header}: значение есть')
            if header != 'Цена продажи, ₽':
                total += float(value)
            else:
                price = float(value)
        net = float(_column(econ, 'ЧП на 1 ед., ₽')[0][2])
        self.assertAlmostEqual(total, price - net, places=2, msg='Σ затрат = цена − ЧП')
        self.assertAlmostEqual(total, 2000.0 - 417.0, places=2)
        self.assertAlmostEqual(net, 417.0, places=2, msg='ЧП файла = ЧП приложения')
        self.assertAlmostEqual(float(_column(econ, 'Маржа, %')[0][2]), 20.9, places=1)

    def test_results_are_formulas_over_this_sheet(self):
        econ = _cells_by_sheet(self.render([_row()]))['Юнит-экономика'][1]
        letters = {v: re.match(r'[A-Z]+', ref).group() for ref, _f, v in econ if re.match(r'[A-Z]+1$', ref)}
        formulas = {ref: f for ref, f, _v in econ}
        cost, comm = letters['Себестоимость, ₽'] + '2', letters['Комиссия площадки, ₽'] + '2'
        logi, other = letters['Логистика, ₽/ед.'] + '2', letters['Прочие расходы, ₽/ед.'] + '2'
        tax = letters['Налог, ₽/ед.'] + '2'
        self.assertEqual(formulas[letters['Всего расходов, ₽/ед.'] + '2'],
                         f'ROUND({cost}+{comm}+{logi}+{other}+{tax},2)')
        revenue = letters['Выручка, ₽/ед.'] + '2'
        total = letters['Всего расходов, ₽/ед.'] + '2'
        self.assertEqual(formulas[letters['ЧП на 1 ед., ₽'] + '2'], f'ROUND({revenue}-{total},2)')
        net = letters['ЧП на 1 ед., ₽'] + '2'
        margin = formulas[letters['Маржа, %'] + '2']
        self.assertIn('IFERROR(ROUND(', margin)
        self.assertIn(f'{net}/{revenue}', margin)
        self.assertIn(total, formulas[letters['Цена безубыточности, ₽'] + '2'])
        # Ни одна формула не тянет на первый лист, кроме идентификации строки.
        for header in ('Выручка, ₽/ед.', 'Всего расходов, ₽/ед.', 'ЧП на 1 ед., ₽', 'Маржа, %',
                       'Наценка к закупке, %', 'Цена безубыточности, ₽'):
            self.assertNotIn("Товары'!", formulas[letters[header] + '2'], header)

    def test_edited_input_recalculates_the_same_formula(self):
        econ = _cells_by_sheet(self.render([_row()]))['Юнит-экономика'][1]
        headers = _headers(econ)
        values = {h: float(_column(econ, h)[0][2]) for h in headers[3:]}
        self.assertEqual(headers[3:], ['Цена продажи, ₽', 'Себестоимость, ₽', 'Комиссия площадки, ₽',
                                       'Логистика, ₽/ед.', 'Прочие расходы, ₽/ед.', 'Налог, ₽/ед.',
                                       'Выручка, ₽/ед.', 'Всего расходов, ₽/ед.', 'ЧП на 1 ед., ₽',
                                       'Маржа, %', 'Наценка к закупке, %', 'Цена безубыточности, ₽'])

        def recalc(price):
            # Ровно то, что сделает Excel по формулам листа.
            total = round(values['Себестоимость, ₽'] + values['Комиссия площадки, ₽'] +
                          values['Логистика, ₽/ед.'] + values['Прочие расходы, ₽/ед.'] +
                          values['Налог, ₽/ед.'], 2)
            net = round(price - total, 2)
            return net, U.econ_pct(net, price, 1)

        # Кэш файла уже равен пересчёту формул — расхождений после открытия нет.
        self.assertEqual(recalc(values['Цена продажи, ₽']),
                         (values['ЧП на 1 ед., ₽'], values['Маржа, %']))
        net, margin = recalc(2500.0)
        self.assertAlmostEqual(net, 917.0, places=2, msg='подняли цену — ЧП вырос')
        self.assertGreater(margin, values['Маржа, %'])

    def test_missing_economics_stays_empty(self):
        econ = _cells_by_sheet(self.render([_row(), _row(article='A-3', modelReviewRequired=True)]))['Юнит-экономика'][1]
        for header in ('Прочие расходы, ₽/ед.', 'Всего расходов, ₽/ед.', 'ЧП на 1 ед., ₽', 'Маржа, %'):
            # Вход «прочие расходы» — тоже пустой (его нельзя вычислить без
            # остатка), а у результатов остаётся формула с пустым кэшем: «0»
            # читался бы как «прибыли нет» и после правки стал бы настоящим нулём.
            values = [v for _ref, _f, v in _column(econ, header)]
            if header == 'Прочие расходы, ₽/ед.':
                self.assertEqual(values, ['3.0'], 'вторая строка — без входа')
            else:
                self.assertEqual(values[-1], None, f'{header}: пустой кэш, а не ноль')

    def test_column_formats_follow_the_sheet(self):
        xml = _cells_by_sheet(self.render([_row()]))['Юнит-экономика'][0]
        styles = re.findall(r'<\w*:?c r="[A-Z]+2"[^>]* s="(\d+)"', xml)
        self.assertTrue(styles, 'у ячеек листа 2 есть свои стили')
        self.assertGreater(len(set(styles)), 1, 'текст и числа оформлены по-разному')
        self.assertIn('A1:O2', xml, 'автофильтр покрывает все 15 колонок листа 2')


class ExportTwoSheetsEngineTests(unittest.TestCase):
    """Настоящий `export_catalog_xlsx_bytes` на SQLite, без подделки листов."""

    def setUp(self):
        import sqlite3
        self.conn = sqlite3.connect(':memory:')
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(
            'CREATE TABLE products(article TEXT,brand TEXT,name TEXT,cost REAL,price REAL,PRIMARY KEY(article,brand));'
            'CREATE TABLE eco_results(article TEXT,brand TEXT,total REAL,profit REAL,margin REAL,roi REAL,'
            'break_even REAL,target REAL,fields_json TEXT,PRIMARY KEY(article,brand));')
        self.conn.executemany('INSERT INTO products VALUES(?,?,?,?,?)',
                              [('A-1', 'PATRON', 'Первый', 900.0, 2000.0),
                               ('A-2', 'PATRON', 'Второй', 700.0, 1500.0)])
        self.conn.executemany('INSERT INTO eco_results VALUES(?,?,?,?,?,?,?,?,?)',
                              [('A-1', 'PATRON', 1583.0, 417.0, 20.9, 46.3, 1500.0, 2400.0,
                                json.dumps({'effPrice': 2000.0, 'multUsed': 1.0, 'commission': 360.0,
                                            'logistics': 120.0, 'lastMile': 80.0, 'scDelivery': 0.0,
                                            'tax': 120.0})),
                               ('A-2', 'PATRON', 1343.0, 157.0, 10.5, 22.4, 1100.0, 1800.0,
                                json.dumps({'effPrice': 1500.0, 'multUsed': 1.0, 'commission': 300.0,
                                            'logistics': 100.0, 'lastMile': 60.0, 'scDelivery': 0.0,
                                            'tax': 90.0}))])

    def tearDown(self):
        self.conn.close()

    def build(self, columns=None, sheets=None, meta=None):
        columns = columns or [('article', 'Артикул'), ('brand', 'Бренд'), ('name', 'Название'),
                              ('cost', 'Закупка, ₽'), ('price', 'Цена, ₽')]
        meta = meta or [dict(key=k, group='in', width=14, format='@' if k in ('article', 'brand', 'name') else '#,##0.00')
                        for k, _n in columns]
        sheets = sheets or [{'name': U.PRODUCT_SHEET, 'indices': list(range(len(columns)))},
                            {'name': U.ECON_SHEET, 'indices': list(range(len(columns)))}]
        columns = [list(c) for c in columns]
        return U.export_catalog_xlsx_bytes(self.conn, columns=columns, sheets=sheets, column_meta=meta)

    def test_real_writer_builds_two_sheets(self):
        book = _cells_by_sheet(self.build())
        self.assertEqual(list(book), ['Товары', 'Юнит-экономика'])
        econ = book['Юнит-экономика'][1]
        self.assertEqual(_headers(econ), [c[1] for c in U.ECON_COLUMNS])
        cells = {ref: (f, v) for ref, f, v in econ}
        self.assertEqual(cells['A2'][0], "'Товары'!A2")
        self.assertEqual(cells['B2'][1], 'PATRON')
        # ЧП в SQLite — 417; входы листа дают ровно цену минус ЧП.
        total = sum(float(_column(econ, h)[0][2]) for h in
                    ('Себестоимость, ₽', 'Комиссия площадки, ₽', 'Логистика, ₽/ед.',
                     'Прочие расходы, ₽/ед.', 'Налог, ₽/ед.'))
        self.assertAlmostEqual(total, 2000.0 - 417.0, places=2)
        self.assertAlmostEqual(float(_column(econ, 'Маржа, %')[0][2]), U.econ_pct(417.0, 2000.0, 1))
        # Порог — результат формулы листа (затраты / доля выручки после налога),
        # а не число солвера: иначе Excel пересчитал бы ячейку при открытии.
        self.assertAlmostEqual(float(_column(econ, 'Цена безубыточности, ₽')[0][2]),
                               U.econ_break_even(1583.0, 120.0, 2000.0), places=2)
        self.assertAlmostEqual(float(_column(econ, 'Наценка к закупке, %')[0][2]), 122.2, places=1)

    def test_product_sheet_keeps_its_own_formats(self):
        """Форматы колонок не сдвигаются: у листа 2 свои индексы, у листа 1 свои."""
        book = _cells_by_sheet(self.build())
        product = book['Товары'][0]
        econ = book['Юнит-экономика'][0]
        # Стиль ячейки = индекс колонки профиля + 2, и он не должен сдвигаться
        # из-за колонок листа 2: A2 — текст, D2 — число.
        self.assertIn('r="A2" t="inlineStr" s="2"', product)
        self.assertIn('r="D2" s="5"', product)
        self.assertIn('A1:O3', econ, 'автофильтр листа 2 по 15 колонкам')

    def test_without_two_sheets_nothing_changes(self):
        """Один лист или другое имя — прежнее поведение, без сюрпризов."""
        blob = self.build(sheets=[{'name': 'Каталог', 'indices': [0, 1, 2]}],
                          meta=[dict(key=k, group='in', width=14, format='') for k in ('article', 'brand', 'name')],
                          columns=[('article', 'Артикул'), ('brand', 'Бренд'), ('name', 'Название')])
        book = _cells_by_sheet(blob)
        self.assertEqual(list(book), ['Каталог'])
        self.assertEqual(_headers(book['Каталог'][1]), ['Артикул', 'Бренд', 'Название'])


if __name__ == '__main__':
    unittest.main()

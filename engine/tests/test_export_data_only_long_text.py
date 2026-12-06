"""v12.9.206: серверная выгрузка «данные без расчётов» тоже уважает лимит Excel.

Раньше export_data_only_file писал длинный текст как есть: клиент уже сокращал
ячейку с видимой пометкой и предупреждал, а серверный путь собирал книгу,
которую Excel открывал с ошибкой (ячейка длиннее 32 767 знаков). Тест держит
паритет: значение сокращается, пометка видна, отчёт о сокращении доходит до
вызывающего кода, а CSV остаётся без потерь.
"""
import csv
import io
import pathlib
import sqlite3
import sys
import unittest
import xml.etree.ElementTree as ET
import zipfile

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import uc_engine as E

LONG = 'Ц' * 41066
COLUMNS = [dict(key='article', name='Артикул'), dict(key='note', name='Примечание')]


class DataOnlyLongText(unittest.TestCase):
    def _conn(self):
        conn = sqlite3.connect(':memory:')
        token = E.app_catalog_state(conn, 'begin', dict(total=2, metadata={}))['token']
        E.app_catalog_state(conn, 'chunk', dict(token=token, part=0, chunk=dict(
            rows=[dict(article='A1', note=LONG), dict(article='A2', note='коротко')])))
        E.app_catalog_state(conn, 'commit', dict(token=token))
        return conn

    def test_xlsx_truncates_and_reports(self):
        conn = self._conn()
        try:
            with E.export_data_only_file(conn, COLUMNS, 'xlsx') as output:
                payload = output.read()
                warnings = getattr(output, 'export_warnings', None)
        finally:
            conn.close()
        self.assertIsNotNone(warnings, 'отчёт о сокращении должен дойти до ответа')
        cut = warnings['truncated_cells'][0]
        self.assertEqual(cut['column'], 'Примечание')
        self.assertEqual(cut['cells'], 1)
        self.assertEqual(cut['max_len'], len(LONG))
        with zipfile.ZipFile(io.BytesIO(payload)) as book:
            sheet = book.read('xl/worksheets/sheet1.xml').decode('utf-8')
        texts = [node.text or '' for node in ET.fromstring(sheet.encode('utf-8')).iter(
            '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t')]
        marked = [t for t in texts if 'сокращено до' in t]
        self.assertEqual(len(marked), 1, 'длинная ячейка помечена, а не обрезана молча')
        self.assertLessEqual(len(marked[0]), E.XLSX_CELL_MAX)
        self.assertIn('41066', marked[0])
        self.assertIn('коротко', texts)

    def test_csv_keeps_full_text(self):
        conn = self._conn()
        try:
            with E.export_data_only_file(conn, COLUMNS, 'csv') as output:
                text = output.read().decode('utf-8-sig')
                self.assertIsNone(getattr(output, 'export_warnings', None), 'в CSV сокращать нечего')
        finally:
            conn.close()
        table = list(csv.reader(io.StringIO(text), delimiter=';'))
        self.assertEqual(table[1][1], LONG)


if __name__ == '__main__':
    unittest.main()

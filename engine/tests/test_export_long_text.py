"""Длинная ячейка каталога больше не ломает XLSX и не сокращается молча.

До v12.9.203 клиент отказывался строить книгу, если ячейка длиннее лимита
Excel 32 767 символов («Excel не сможет сохранить эту выгрузку»), а движок
резал значение без следа. На реальном каталоге это OE-список из 41 066
символов у артикула PPK10207.
"""
import io
import json
import pathlib
import re
import sys
import tempfile
import threading
import unittest
import zipfile
from http.client import HTTPConnection

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

import uc_engine as U

LONG = 'OE' + 'X' * 41064          # 41 066 символов — как в реальном OZON.csv
LONG_LEN = len(LONG)


def _cell_texts(blob):
    with zipfile.ZipFile(io.BytesIO(blob)) as archive:
        sheet = archive.read('xl/worksheets/sheet1.xml').decode('utf-8')
    return re.findall(r'<(?:\w+:)?t[^>]*>(.*?)</(?:\w+:)?t>', sheet, re.S), sheet


class ExportLongTextTests(unittest.TestCase):
    def test_writer_shortens_with_marker_and_reports(self):
        notes = {}
        blob = U._xlsx_from_rows(
            ['OE-номера (через /)', 'Артикул'],
            [[LONG, 'PPK10207']],
            'Каталог', cell_notes=notes)
        cells, sheet = _cell_texts(blob)

        self.assertTrue(notes, 'отчёт о сокращении пуст')
        entry = notes[next(iter(notes))]
        self.assertEqual(entry['cells'], 1)
        self.assertEqual(entry['max_len'], LONG_LEN)
        self.assertEqual(entry['column'], 'OE-номера (через /)')

        self.assertTrue(all(len(c) <= U.XLSX_CELL_MAX for c in cells), [len(c) for c in cells])
        self.assertTrue(any(f'сокращено до {U.XLSX_CELL_MAX} из {LONG_LEN}' in c for c in cells))
        self.assertIn('PPK10207', sheet, 'остальные колонки не страдают')

    def test_exact_limit_is_untouched(self):
        notes = {}
        U._xlsx_from_rows(['A'], [['Y' * U.XLSX_CELL_MAX]], 'Лист', cell_notes=notes)
        self.assertEqual(notes, {}, 'ровно лимит сокращать не нужно')

    def test_marker_fits_the_limit(self):
        notes = {}
        blob = U._xlsx_from_rows(['A'], [[LONG]], 'Лист', cell_notes=notes)
        cells, _ = _cell_texts(blob)
        cut = next(c for c in cells if 'сокращено' in c)
        self.assertLessEqual(len(cut), U.XLSX_CELL_MAX)

    def test_http_export_reports_truncated_cells(self):
        """Тот же канал, что и «часть формул заменена значениями»."""
        tmp = pathlib.Path(tempfile.mkdtemp())
        saved = (U.DATA, U.DB_PATH, U.TOKEN_PATH)
        U.DATA, U.DB_PATH, U.TOKEN_PATH = tmp, tmp / 'engine.db', tmp / 'token.txt'
        server = None
        try:
            conn = U.db()
            conn.execute("INSERT OR REPLACE INTO products(article,brand,name,visible) VALUES(?,?,?,?)",
                         ('PPK10207', 'PATRON', 'Длинный OE', '1'))
            conn.commit()

            server = U.ThreadingHTTPServer(('127.0.0.1', 0), U.Handler)
            threading.Thread(target=server.serve_forever, daemon=True).start()

            body = {
                'columns': [['__export_0', 'OE-номера (через /)']],
                'export_cells': [{'article': 'PPK10207', 'brand': 'PATRON',
                                  'values': [LONG], 'formula_context': {}}],
                'column_meta': [{'key': '__export_0', 'group': 'in', 'server_formula': False,
                                 'custom': None, 'custom_format': False, 'custom_text': True,
                                 'width': 26, 'format': '@'}],
                'formula_options': {'enabled': True, 'dim_unit': 'cm'},
                'sheets': [{'name': 'Юнит-экономика', 'indices': [0]}],
                'protect': False,
            }
            client = HTTPConnection('127.0.0.1', server.server_address[1], timeout=60)
            client.request('POST', '/export/catalog.xlsx', body=json.dumps(body),
                           headers={'Content-Type': 'application/json',
                                    'X-UC-Token': U.get_token(), 'Host': '127.0.0.1'})
            response = client.getresponse()
            payload = response.read()
            self.assertEqual(response.status, 200, payload[:200])

            warnings = json.loads(response.getheader('X-UC-Export-Warnings'))
            self.assertEqual(warnings['truncated_cells'],
                             [{'column': 'OE-номера (через /)', 'cells': 1, 'max_len': LONG_LEN}])

            cells, _ = _cell_texts(payload)
            self.assertTrue(all(len(c) <= U.XLSX_CELL_MAX for c in cells), [len(c) for c in cells])
            self.assertTrue(any(f'сокращено до {U.XLSX_CELL_MAX} из {LONG_LEN}' in c for c in cells))
        finally:
            if server is not None:
                server.shutdown()
                server.server_close()
            U.DATA, U.DB_PATH, U.TOKEN_PATH = saved


if __name__ == '__main__':
    unittest.main()

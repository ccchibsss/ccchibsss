# -*- coding: utf-8 -*-
"""Обогащение из папки маркетплейса: правила двух ключей и выгрузки.

Синтетика в форматах файлов владельца (прайс ОПТ РФ, кросс-лист,
весогабариты, штрихкоды, фото, стандартные ОВХ).
"""
import sys
import tempfile
import unittest
from pathlib import Path

ENGINE = Path(__file__).resolve().parent
sys.path.insert(0, str(ENGINE.parent))
import uc_engine as U            # noqa: E402

M = U  # обогащение папки живёт в движке: enrich_marketplace_folder


COLS = ['Номер', 'Номер 2', 'GTIN', 'ТНВЭД', 'Описание', 'Примечание', 'Торговая марка',
        'Код продажи РФ', 'Валюта РФ', 'БАЗА OLD', 'БАЗА NEW', 'ДИСТРИБЬЮТОР',
        'ДИЛЕР', 'ТОРГОВЫЙ', 'РОЦ', 'РРЦ МП', 'Кратность']

# как в файле «ОПТ РФ»: БАЗА OLD/NEW, ДИСТРИБЬЮТОР/ДИЛЕР/ТОРГОВЫЙ/РОЦ/РРЦ МП, Кратность
PRICE = [
    ['003426', 'PBP1067', '4814255279397', '8708309109', 'Колодки тормозные дисковые',
     '', 'PATRON', '1', 'RUB', '1722', '1100', '1059.03', '1145.13', '1248.45',
     '1429', '1787', '1'],
    ['003500', 'PBP2000', '', '', 'Колодки тормозные дисковые', '', 'PATRON', '1', 'RUB',
     '900', '950', '', '', '', '', '1200', '2'],
]


def _xlsx(rows, sheet='Лист1'):
    with U._xlsx_from_rows_file(rows[0], rows[1:], sheet) as out:
        return out.read()


class EnrichmentFromFolder(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        self.src = self.tmp / 'Для загрузки'
        self.src.mkdir()

    def write(self, name, rows):
        (self.src / name).write_bytes(_xlsx(rows))

    def test_file_kinds_from_headers(self):
        """Каждый файл папки распознаётся по шапке и попадает в свою роль."""
        self.write('ОПТ РФ ноябрь 02.11.xlsx', [COLS] + PRICE)
        self.write('Кросс листы.xlsx', [['Артикул', 'Бренд', 'OE'],
                                        ['PBP1067', 'PATRON', '4251020012']])
        self.write('Весогабариты.xlsx', [['Артикул', 'Длина', 'Ширина', 'Высота', 'Вес (кг)',
                                          'Объёмный вес', 'Бренд'],
                                         ['PBP1067', 25, 10, 6, 1.2, 0.7, 'PATRON']])
        self.write('Штрих кода и кратность.xlsx', [['Бренд', 'Артикул', 'Штрих код', 'Кратность'],
                                                  ['PATRON', 'PBP1067', '4814255279397', 1]])
        self.write('Ссылки на фото.xlsx', [['Артикул', 'Бренд', 'Ссылка на изображение'],
                                          ["'PBP1067", 'PATRON', 'https://x/1.jpg']])
        self.write('стандартные весогабариты.xlsx', [['Категория', 'Длина', 'Ширина',
                                                      'Высота', 'Вес', 'Ед. длины', 'Ед. веса'],
                                                     ['Колодки тормозные дисковые',
                                                      30, 12, 8, 1.5, 'см', 'кг']])
        stats = M.enrich_marketplace_folder(
            self.src, self.tmp / 'out', self.tmp / 'kinds.db',
            str(U.BASE.parent / 'arena-project' / 'settings.snapshot.json'))
        kinds = {item['kind'] for item in stats['files']}
        self.assertEqual(kinds, {'price', 'crosses', 'dimensions', 'barcodes',
                                 'photos', 'std_dims'})
        by_kind = {item['kind']: item for item in stats['files']}
        self.assertEqual(by_kind['dimensions']['accepted'], 1)
        self.assertEqual(by_kind['std_dims']['accepted'], 1)

    def test_full_run_two_keys_only(self):
        self.write('ОПТ РФ ноябрь 02.11.xlsx', [COLS] + PRICE)
        self.write('Кросс листы.xlsx', [['Артикул', 'Бренд', 'OE'],
                                        ['PBP1067', 'PATRON', '4251020012'],
                                        ['ZZZ1', 'OTHER', '4251020012']])
        self.write('Весогабариты.xlsx', [['Артикул', 'Бренд', 'Длина', 'Ширина',
                                          'Высота', 'Вес'],
                                         ['PBP1067', 'PATRON', 25, 10, 6, 1.2]])
        self.write('Штрих кода и кратность.xlsx', [['Бренд', 'Артикул', 'Штрих код', 'Кратность'],
                                                  ['PATRON', 'PBP1067', '4814255279397', 1]])
        self.write('Ссылки на фото.xlsx', [['Артикул', 'Бренд', 'Ссылка на изображение'],
                                          ["'PBP1067", 'PATRON', 'https://x/1.jpg']])
        self.write('стандартные весогабариты.xlsx', [['Категория', 'Длина', 'Ширина',
                                                      'Высота', 'Вес', 'Ед. длины', 'Ед. веса'],
                                                     ['Колодки тормозные дисковые',
                                                      30, 12, 8, 1.5, 'см', 'кг']])
        out = self.tmp / 'out'
        stats = M.enrich_marketplace_folder(
            self.src, out, self.tmp / 'c.db',
            str(U.BASE.parent / 'arena-project' / 'settings.snapshot.json'),
            calc_std_dims=True)

        self.assertEqual(stats['products'], 2, 'справочники не расширяют каталог')
        conn = U.db()
        rows = {(r['article'], r['brand']): dict(r) for r in conn.execute('SELECT * FROM products')}
        self.assertNotIn(('ZZZ1', 'OTHER'), rows)
        sku = rows[('PBP1067', 'PATRON')]
        self.assertEqual(sku['length'], 25)                    # комплект из файла
        self.assertEqual(sku['weight'], 1.2)
        self.assertEqual(sku['image_url'], 'https://x/1.jpg')  # апостроф снят
        self.assertTrue(sku['oe_numbers'])
        # заполненные прайсом значения не перетёрты
        self.assertEqual(round(sku['price'], 2), 1787)     # РРЦ МП
        self.assertEqual(round(sku['cost'], 2), 1100)      # БАЗА NEW
        # у второго SKU габаритов нет — берутся стандартные только для расчёта
        other = rows[('PBP2000', 'PATRON')]
        self.assertEqual(U.num(other['length']), 0, 'стандартные ОВХ не пишутся в каталог')
        self.assertTrue(other['target_price'] > 0, 'расчёт по стандартным ОВХ выполняется')
        conn.close()

        catalog = (out / 'обогащённый_каталог.csv').read_text(encoding='utf-8-sig')
        self.assertIn('PBP1067', catalog)
        self.assertTrue((out / 'отчёт_обогащения.md').exists())
        ozon = out / 'ozon_шаблон_обогащённый.xlsx'
        self.assertTrue(ozon.stat().st_size > 1000)
        self.assertIn('Товары', U._xlsx_sheet_rows(ozon.read_bytes()).__repr__())

    def test_existing_values_win(self):
        self.write('ОПТ РФ ноябрь 02.11.xlsx', [COLS] + PRICE)
        out = self.tmp / 'out'
        M.enrich_marketplace_folder(
            self.src, out, self.tmp / 'c2.db',
            str(U.BASE.parent / 'arena-project' / 'settings.snapshot.json'))
        conn = U.db()
        row = dict(conn.execute("SELECT * FROM products WHERE article='PBP1067'").fetchone())
        self.assertEqual(row['name'], 'Колодки тормозные дисковые')
        self.assertEqual(row['tnved'], '8708309109')
        self.assertEqual(row['barcode'], '4814255279397')
        conn.close()


if __name__ == '__main__':
    unittest.main()

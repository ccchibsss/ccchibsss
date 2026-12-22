#!/usr/bin/env python3
"""Bounded SQL recalculation regression: bounded working sets, idempotence, stale cleanup."""
import sqlite3
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine import uc_engine as engine

conn = sqlite3.connect(':memory:')
conn.row_factory = sqlite3.Row
conn.executescript(engine.SCHEMA)
for sql in (
    "ALTER TABLE eco_results ADD COLUMN fields_json TEXT DEFAULT '{}'",
    "ALTER TABLE products ADD COLUMN excluded TEXT DEFAULT '0'",
    "ALTER TABLE products ADD COLUMN ym_found REAL DEFAULT 1",
):
    conn.execute(sql)
conn.executemany(
    'INSERT INTO products(article,brand,price,cost,weight,length,width,height,sales) VALUES(?,?,?,?,?,?,?,?,?)',
    [(f'SKU-{i:05d}', 'BRAND', 1000, 300, 1, 10, 10, 10, 1) for i in range(4005)],
)
original = engine._calc_all
seen = []
def bounded(rows, settings):
    seen.append(len(rows))
    return ([{'article': r['article'], 'brand': r['brand'], 'total': 1000, 'profit': 100,
             'margin': 10, 'roi': 20, 'break_even': 500, 'target': 1200, 'fields': {}}
            for r in rows], False)
engine._calc_all = bounded
try:
    first = engine.recalc_catalog(conn, {'mp_scope': 'OZON'})
    assert first['recalculated'] == 4005 and first['total_sku'] == 4005
    assert max(seen) <= 2000 and len(seen) == 3, seen
    seen.clear()
    second = engine.recalc_catalog(conn, {'mp_scope': 'OZON'})
    assert second['recalculated'] == 0 and second['skipped'] == 4005
    conn.execute("DELETE FROM products WHERE article='SKU-00000'")
    third = engine.recalc_catalog(conn, {'mp_scope': 'OZON'})
    assert third['recalculated'] == 0 and third['total_sku'] == 4004
    assert conn.execute('SELECT COUNT(*) FROM eco_results').fetchone()[0] == 4004
finally:
    engine._calc_all = original
    conn.close()
print('OK: SQLite recalculation uses <=2000-row working sets, incremental hashes, stale-row cleanup')

"""Keep the bounded SQL recalculation regression under the engine test tree."""
import pathlib
import runpy


def test_bounded_sql_recalculation():
    source = pathlib.Path(__file__).resolve().parents[2] / 'tests' / 'sql-bounded-recalc.py'
    runpy.run_path(str(source), run_name='__main__')


if __name__ == '__main__':
    test_bounded_sql_recalculation()

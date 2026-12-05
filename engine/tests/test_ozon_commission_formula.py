"""Regression: the Python engine must price the Ozon fee the same way the browser does.

Since 01.12.2026 Ozon charges a commission computed from the extreme price (ПЦТ),
not a flat percentage of the sale price:

    Кп   = (ПЦТ − sale price − loyalty) / ПЦТ
    fee  = max( ПЦТ × (rate − modifier) × 1% ,  ПЦТ × (rate − modifier − Кп) )

The browser model got this in v12.9.199, while engine/uc_engine.py kept the old
`price × rate / 100` line. The engine is the second calculation loop used for
reconciliation, so a divergence there is worse than no engine at all: it either
silently "confirms" a wrong profit or flags a correct one as an error.

CI caught exactly this: engine tests run `tests/export-formulas-reference.js`
against index.html, and the commission template no longer matched.
"""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))
import uc_engine as E  # noqa: E402  (registers bundled modules)
from export_formulas import cached_formula  # noqa: E402


def ozon_unit(price, limit=0.0, modifier=0.0, rate=52.0, sc=False, weight=1.0):
    st = {
        'commission_pct': rate, 'transfer_pct': 1.5,
        'tax_regime': 'usn_income_6', 'tax_pct': 6,
        '_weight': weight, '_billable_weight': weight,
        'pack': 18, 'transit': 30,
        'ozon': {
            'fulfillment': 'FBS', 'ship_discount_pp': 0,
            'limit_price': limit, 'fee_modifier_pct': modifier,
            'sc_delivery_on': sc, 'sc_base': 7, 'sc_per_kg': 1, 'sc_max': 39,
            'handover_mode': 'sc_self', 'last_mile': 25,
            'logistics_manual': 90, 'processing': 10,
        },
    }
    return E.ozon_unit(price, 1000, st)


def part(unit, name):
    return unit['_monthly_parts'][unit['_expense_names'].index(name)]


class OzonCommissionFormula(unittest.TestCase):
    def test_official_examples(self):
        """Worked examples published by Ozon for ПЦТ 4000 / rate 52%."""
        cases = [
            (2000, 4000, 80.0),     # 50% discount: 4000 × (52% − 50%)
            (1600, 4000, 20.8),     # 60% discount: 1% floor of the rate engages
            (4000, 4000, 2080.0),   # sold at the extreme price: full rate
            (5000, 4000, 3080.0),   # above ПЦТ: the markup goes to the platform
            (900, 1000, 420.0),     # ПЦТ 1000: 1000 × (52% − 10%)
        ]
        for price, limit, want in cases:
            with self.subTest(price=price, limit=limit):
                self.assertAlmostEqual(ozon_unit(price, limit)['commission'], want, places=2)

    def test_seller_keeps_the_same_money_at_any_price(self):
        """The 'доход не изменится' promise: seller nets ПЦТ × (1 − rate)."""
        low = ozon_unit(900, 1000, rate=20)
        high = ozon_unit(1100, 1000, rate=20)
        self.assertAlmostEqual(low['commission'], 100.0, places=2)
        self.assertAlmostEqual(high['commission'], 300.0, places=2)
        self.assertAlmostEqual(900 - low['commission'], 800.0, places=2)
        self.assertAlmostEqual(1100 - high['commission'], 800.0, places=2)

    def test_no_limit_price_keeps_legacy_numbers(self):
        """With ПЦТ = 0 the old 'rate × price' must be reproduced exactly."""
        self.assertAlmostEqual(ozon_unit(1290)['commission'], 670.8, places=2)

    def test_rate_modifier_lowers_the_base(self):
        """Км (e.g. deferral discount) reduces the rate itself, not the discount share."""
        self.assertAlmostEqual(ozon_unit(4000, 4000, modifier=1.8)['commission'], 2008.0, places=2)

    def test_delivery_to_sorting_centre(self):
        """01.12.2026: up to 7 ₽ for ≤3 kg, +1 ₽/kg above, capped at 39 ₽; off by default."""
        for weight, want in [(1, 7.0), (3, 7.0), (10, 14.0), (50, 39.0)]:
            with self.subTest(weight=weight):
                self.assertAlmostEqual(part(ozon_unit(2000, 4000, sc=True, weight=weight), 'scSortDelivery'), want, places=2)
        self.assertEqual(part(ozon_unit(2000, 4000, sc=False), 'scSortDelivery'), 0.0)

    def test_excel_template_matches_the_model(self):
        """The generated XLSX formula must use MAX() over ПЦТ, not a flat rate."""
        formula = cached_formula('commission', 5, {'limitPrice': 'O', 'commPct': 'Q', 'feeModPct': 'R', 'effPrice': 'S'}, 1.25)
        self.assertIsNotNone(formula)
        self.assertIn('MAX(O5*(Q5-R5)/100', formula)
        self.assertIn('IF(O5>0', formula)
        # Without ПЦТ the second branch is the legacy flat rate.
        self.assertIn('ROUND(ROUND(S5*Q5/100,2),2)', formula)


if __name__ == '__main__':
    unittest.main()

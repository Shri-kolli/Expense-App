import json
import os
import sys
import unittest
from decimal import Decimal
from unittest.mock import Mock, patch

os.environ.setdefault('TABLE_NAME', 'test-expenses')
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'functions'))
import main


class MonthlyCarryoverTests(unittest.TestCase):
    def test_manual_carryover_survives_summary_recalculation(self):
        table = Mock()
        table.query.side_effect = [
            {'Items': [{'amount': Decimal('20'), 'type': 'expense', 'categoryId': 'food'}]},
            {'Items': [{'categoryId': 'food', 'type': 'expense', 'monthlyLimit': Decimal('100')}]},
        ]
        existing_summaries = {
            '2026-11': {'categoryCarryover': {'food': Decimal('50')}},
            '2026-12': {'carryoverFromPreviousManual': Decimal('40')},
        }
        saved = []

        with patch.object(main, 'table', table), \
                patch.object(main, 'get_summary_item', side_effect=existing_summaries.get), \
                patch.object(main, 'save_summary', side_effect=saved.append):
            response = main.get_monthly_summary('2026-12')

        summary = json.loads(response['body'])['summary']
        self.assertEqual(summary['carryoverFromPrevious'], 40)
        self.assertEqual(summary['categoryCarryoverFromPrevious'], {'food': 40})
        self.assertEqual(summary['categoryCarryover'], {'food': 120})
        self.assertEqual(summary['currentBalance'], 20)
        self.assertEqual(saved[0]['carryoverFromPreviousManual'], Decimal('40'))

    def test_category_overrides_recalculate_the_total_and_budget_carryovers(self):
        table = Mock()
        table.query.side_effect = [
            {'Items': [{'amount': Decimal('20'), 'type': 'expense', 'categoryId': 'food'}]},
            {'Items': [
                {'categoryId': 'food', 'type': 'expense', 'monthlyLimit': Decimal('100')},
                {'categoryId': 'rent', 'type': 'expense', 'monthlyLimit': Decimal('80')},
            ]},
        ]
        existing_summaries = {
            '2026-11': {'categoryCarryover': {'food': Decimal('50')}},
            '2026-12': {'categoryCarryoverFromPreviousManual': {
                'food': Decimal('40'),
                'rent': Decimal('-10'),
            }},
        }
        saved = []

        with patch.object(main, 'table', table), \
                patch.object(main, 'get_summary_item', side_effect=existing_summaries.get), \
                patch.object(main, 'save_summary', side_effect=saved.append):
            response = main.get_monthly_summary('2026-12')

        summary = json.loads(response['body'])['summary']
        self.assertEqual(summary['carryoverFromPrevious'], 30)
        self.assertEqual(summary['categoryCarryoverFromPrevious'], {'food': 40, 'rent': -10})
        self.assertEqual(summary['categoryCarryover'], {'food': 120, 'rent': 70})
        self.assertEqual(summary['currentBalance'], 10)
        self.assertEqual(saved[0]['categoryCarryoverFromPreviousManual'], {
            'food': Decimal('40'),
            'rent': Decimal('-10'),
        })

    def test_setting_carryover_persists_manual_amount_for_sheet(self):
        saved = []
        with patch.object(main, 'get_summary_item', return_value={'month': '2026-12'}), \
                patch.object(main, 'save_summary', side_effect=saved.append), \
                patch.object(main, 'get_monthly_summary', return_value={'statusCode': 200}):
            result = main.update_monthly_carryover('2026-12', {'carryoverFromPrevious': '-125.50'})

        self.assertEqual(result, {'statusCode': 200})
        self.assertEqual(saved[0]['carryoverFromPreviousManual'], Decimal('-125.50'))

    def test_setting_category_amounts_saves_each_value_and_sum(self):
        table = Mock()
        table.query.return_value = {'Items': [
            {'categoryId': 'food', 'type': 'expense', 'monthlyLimit': Decimal('100')},
            {'categoryId': 'rent', 'type': 'expense', 'monthlyLimit': Decimal('80')},
        ]}
        saved = []
        with patch.object(main, 'table', table), \
                patch.object(main, 'get_summary_item', return_value={'month': '2026-12'}), \
                patch.object(main, 'save_summary', side_effect=saved.append), \
                patch.object(main, 'get_monthly_summary', return_value={'statusCode': 200}):
            result = main.update_monthly_carryover('2026-12', {
                'categoryCarryoverFromPrevious': {'food': '25.50', 'rent': '-5'},
            })

        self.assertEqual(result, {'statusCode': 200})
        self.assertEqual(saved[0]['categoryCarryoverFromPreviousManual'], {
            'food': Decimal('25.50'),
            'rent': Decimal('-5'),
        })
        self.assertEqual(saved[0]['carryoverFromPreviousManual'], Decimal('20.50'))

    def test_invalid_manual_carryover_is_rejected(self):
        for value in (True, 'NaN', 'not-an-amount'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                main.update_monthly_carryover('2026-12', {'carryoverFromPrevious': value})

    def test_unknown_category_is_rejected_without_saving(self):
        table = Mock()
        table.query.return_value = {'Items': [
            {'categoryId': 'food', 'type': 'expense', 'monthlyLimit': Decimal('100')},
        ]}
        with patch.object(main, 'table', table), \
                patch.object(main, 'save_summary') as save_summary:
            with self.assertRaisesRegex(ValueError, 'unknown or unbudgeted'):
                main.update_monthly_carryover('2026-12', {
                    'categoryCarryoverFromPrevious': {'unknown': 20},
                })
        save_summary.assert_not_called()


if __name__ == '__main__':
    unittest.main()

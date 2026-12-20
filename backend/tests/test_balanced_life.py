import json
import os
import sys
import unittest
from unittest.mock import Mock, patch

os.environ.setdefault('TABLE_NAME', 'test-expenses')
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'functions'))
import main


class BalancedLifeTests(unittest.TestCase):
    def setUp(self):
        self.table = Mock()
        self.table.name = 'test-expenses'
        self.ssm = Mock()
        self.ssm.get_parameter.return_value = {'Parameter': {'Value': '071956'}}
        self.tx = Mock()
        self.patches = [
            patch.object(main, 'table', self.table),
            patch.object(main, 'ssm', self.ssm),
            patch.object(main, 'dynamodb_client', self.tx),
        ]
        for item in self.patches:
            item.start()
        self.addCleanup(lambda: [item.stop() for item in reversed(self.patches)])

    def test_password_is_server_validated_and_not_logged(self):
        main.require_balanced_life_pin('071956')
        with self.assertRaisesRegex(ValueError, 'Incorrect'):
            main.require_balanced_life_pin('000000')
        with self.assertRaisesRegex(ValueError, 'six-digit'):
            main.require_balanced_life_pin('12345')
        self.ssm.get_parameter.assert_called_with(Name=main.BALANCED_LIFE_PIN_PARAMETER, WithDecryption=True)

    def test_default_targets_are_created_once(self):
        config_key = main.balanced_key('CONFIG')
        self.table.get_item.side_effect = [
            {},
            {'Item': {'PK': config_key['PK'], 'SK': config_key['SK'], 'monthly': [], 'annual': []}}
        ]
        first = main.ensure_balanced_config()
        second = main.ensure_balanced_config()
        self.assertEqual(len(first['monthly']), 10)
        self.assertEqual(len(first['annual']), 4)
        self.assertEqual(second['monthly'], [])
        self.assertEqual(self.table.put_item.call_count, 1)

    def test_skipped_months_accumulate_carry_and_reopen_without_duplicate_puts(self):
        config = {'monthly': [{'id': 'walk', 'name': 'Long walk', 'target': 1, 'effectiveMonth': '2026-01', 'archived': False}]}
        items = {main.balanced_month_key('2026-01', 'walk')['SK']: {
            **main.balanced_month_key('2026-01', 'walk'), 'activityId': 'walk', 'name': 'Long walk',
            'target': 1, 'carryIn': 0, 'completed': 0, 'remaining': 1, 'period': '2026-01'
        }}
        def get_item(Key, **kwargs):
            item = items.get(Key['SK'])
            return {'Item': item} if item else {}
        def put_item(Item, **kwargs):
            items[Item['SK']] = Item
        self.table.get_item.side_effect = get_item
        self.table.put_item.side_effect = put_item
        self.table.query.return_value = {'Items': []}
        with patch.object(main, 'ensure_balanced_config', return_value=config):
            first = json.loads(main.get_balanced_life_period('2026-03')['body'])['activities'][0]
        self.assertEqual(first['carriedForward'], 2)
        self.assertEqual(first['remaining'], 3)
        puts = self.table.put_item.call_count
        with patch.object(main, 'ensure_balanced_config', return_value=config):
            second = json.loads(main.get_balanced_life_period('2026-03')['body'])['activities'][0]
        self.assertEqual(second['remaining'], 3)
        self.assertEqual(self.table.put_item.call_count, puts)

    def test_done_uses_atomic_guard_and_undo_has_single_use_marker(self):
        key = main.balanced_month_key('2026-11', 'walk')
        item = {**key, 'activityId': 'walk', 'period': '2026-11', 'target': 1, 'remaining': 1, 'completed': 0}
        self.table.get_item.return_value = {'Item': item}
        result = json.loads(main.apply_balanced_life_action({
            'kind': 'month', 'period': '2026-11', 'activityId': 'walk', 'action': 'done', 'eventId': 'event-a'
        })['body'])
        self.assertEqual(result['eventId'], 'event-a')
        done_transaction = self.tx.transact_write_items.call_args.kwargs['TransactItems']
        self.assertEqual(done_transaction[0]['Update']['ConditionExpression'], 'remaining > :zero')
        self.assertIn('attribute_not_exists(PK)', done_transaction[1]['Put']['ConditionExpression'])
        self.assertNotIn('comment', done_transaction[1]['Put']['Item'])
        event_key = main.balanced_key('EVENT#event-a')
        completion = {**event_key, 'eventId': 'event-a', 'activityId': 'walk', 'period': '2026-11',
                      'kind': 'month', 'action': 'done', 'occurredAt': '2026-11-01T10:00:00+00:00'}
        self.table.get_item.side_effect = lambda Key, **kwargs: {'Item': completion if Key == event_key else item}
        main.apply_balanced_life_action({
            'kind': 'month', 'period': '2026-11', 'activityId': 'walk', 'action': 'undo', 'eventId': 'event-a'
        })
        undo_transaction = self.tx.transact_write_items.call_args.kwargs['TransactItems']
        self.assertEqual(len(undo_transaction), 3)
        self.assertEqual(undo_transaction[1]['Update']['ConditionExpression'], 'completed > :zero')
        self.assertIn('attribute_not_exists(PK)', undo_transaction[2]['Put']['ConditionExpression'])
        self.assertIn('activityId = :activity', undo_transaction[0]['ConditionCheck']['ConditionExpression'])

    def test_done_saves_optional_comment_and_rejects_long_comment(self):
        key = main.balanced_month_key('2026-11', 'walk')
        self.table.get_item.return_value = {'Item': {
            **key, 'activityId': 'walk', 'period': '2026-11', 'target': 1, 'remaining': 1, 'completed': 0
        }}
        main.apply_balanced_life_action({
            'kind': 'month', 'period': '2026-11', 'activityId': 'walk', 'action': 'done',
            'eventId': 'commented-event', 'comment': '  Lovely evening  '
        })
        done_put = self.tx.transact_write_items.call_args.kwargs['TransactItems'][1]['Put']
        self.assertEqual(done_put['Item']['comment']['S'], 'Lovely evening')
        with self.assertRaisesRegex(ValueError, '500 characters or fewer'):
            main.apply_balanced_life_action({
                'kind': 'month', 'period': '2026-11', 'activityId': 'walk', 'action': 'done',
                'eventId': 'too-long-event', 'comment': 'x' * 501
            })

    def test_undo_requires_exact_completion_id(self):
        self.table.get_item.return_value = {'Item': {
            **main.balanced_month_key('2026-11', 'walk'), 'activityId': 'walk',
            'period': '2026-11', 'target': 1, 'remaining': 0, 'completed': 1
        }}
        with self.assertRaisesRegex(ValueError, 'completion ID is missing'):
            main.apply_balanced_life_action({
                'kind': 'month', 'period': '2026-11', 'activityId': 'walk', 'action': 'undo'
            })
        self.tx.transact_write_items.assert_not_called()

    def test_undo_only_targets_matching_unreversed_event_when_count_exceeds_target(self):
        event_id = 'older-completion'
        completion_key = main.balanced_key(f'EVENT#{event_id}')
        record_key = main.balanced_month_key('2026-11', 'dinner-mom')
        record = {**record_key, 'activityId': 'dinner-mom', 'period': '2026-11',
                  'target': 1, 'manualAdjustment': 1, 'completed': 2, 'remaining': 0}
        completion = {**completion_key, 'eventId': event_id, 'activityId': 'dinner-mom',
                      'period': '2026-11', 'kind': 'month', 'action': 'done',
                      'occurredAt': '2026-11-01T10:00:00+00:00'}
        self.table.get_item.side_effect = lambda Key, **kwargs: {'Item': completion if Key == completion_key else record}
        main.apply_balanced_life_action({
            'kind': 'month', 'period': '2026-11', 'activityId': 'dinner-mom',
            'action': 'undo', 'eventId': event_id
        })
        tx = self.tx.transact_write_items.call_args.kwargs['TransactItems']
        self.assertEqual(tx[0]['ConditionCheck']['Key']['SK']['S'], completion_key['SK'])
        self.assertEqual(tx[1]['Update']['Key']['SK']['S'], record_key['SK'])
        self.assertEqual(tx[1]['Update']['ConditionExpression'], 'completed > :zero')
        self.assertEqual(tx[2]['Put']['Item']['undoesEventId']['S'], event_id)

    def test_retrying_same_completion_id_does_not_create_another_completion(self):
        event_key = main.balanced_key('EVENT#stable-done-id')
        record_key = main.balanced_month_key('2026-11', 'walk')
        item = {**record_key, 'activityId': 'walk', 'period': '2026-11', 'completed': 1, 'remaining': 2}
        existing = {**event_key, 'eventId': 'stable-done-id', 'action': 'done', 'kind': 'month',
                    'period': '2026-11', 'activityId': 'walk', 'occurredAt': '2026-11-03T09:00:00+00:00'}
        self.table.get_item.side_effect = lambda Key, **kwargs: {'Item': existing if Key == event_key else item}
        result = json.loads(main.apply_balanced_life_action({
            'kind': 'month', 'period': '2026-11', 'activityId': 'walk', 'action': 'done', 'eventId': 'stable-done-id'
        })['body'])
        self.assertEqual(result['activity']['completed'], 1)
        self.tx.transact_write_items.assert_not_called()

    def test_annual_period_does_not_carry_monthly_counts(self):
        config = {'annual': [{'id': 'trip', 'name': 'International trip', 'target': 1, 'effectiveYear': '2026', 'archived': False}]}
        self.table.get_item.return_value = {}
        self.table.put_item.side_effect = lambda Item, **kwargs: None
        self.table.query.return_value = {'Items': []}
        with patch.object(main, 'ensure_balanced_config', return_value=config):
            result = json.loads(main.get_balanced_life_period('2027', 'year')['body'])
        self.assertEqual(result['activities'][0]['remaining'], 1)
        self.assertEqual(result['activities'][0]['carryIn'], 0)
        self.assertEqual(result['kind'], 'year')

    def test_period_read_includes_timed_done_and_undo_history(self):
        config = {'monthly': [{'id': 'walk', 'name': 'Long walk', 'target': 1, 'effectiveMonth': '2026-11', 'archived': False}]}
        key = main.balanced_month_key('2026-11', 'walk')
        self.table.get_item.return_value = {'Item': {**key, 'activityId': 'walk', 'name': 'Long walk', 'period': '2026-11', 'target': 1, 'carryIn': 0, 'completed': 0, 'remaining': 1}}
        self.table.query.return_value = {'Items': [
            {'eventId': 'done-1', 'activityId': 'walk', 'period': '2026-11', 'kind': 'month', 'action': 'done', 'occurredAt': '2026-11-02T09:00:00+00:00', 'comment': 'Lovely evening'},
            {'eventId': 'undo-done-1', 'activityId': 'walk', 'period': '2026-11', 'kind': 'month', 'action': 'undo', 'undoesEventId': 'done-1', 'occurredAt': '2026-11-02T09:05:00+00:00'}
        ]}
        with patch.object(main, 'ensure_balanced_config', return_value=config):
            body = json.loads(main.get_balanced_life_period('2026-11')['body'])
        self.assertEqual([event['action'] for event in body['events']], ['undo', 'done'])
        self.assertEqual(body['events'][0]['activityName'], 'Long walk')
        self.assertEqual(body['events'][1]['occurredAt'], '2026-11-02T09:00:00+00:00')
        self.assertEqual(body['events'][1]['comment'], 'Lovely evening')

    def test_total_required_includes_manual_adjustment_without_changing_target(self):
        config = {'monthly': [{'id': 'dinner-mom', 'name': 'Dinner with Mom', 'target': 1,
                               'effectiveMonth': '2026-11', 'archived': False}]}
        key = main.balanced_month_key('2026-11', 'dinner-mom')
        item = {**key, 'activityId': 'dinner-mom', 'name': 'Dinner with Mom', 'period': '2026-11',
                'target': 1, 'carryIn': 0, 'manualAdjustment': 1, 'completed': 2, 'remaining': 0}
        self.table.get_item.return_value = {'Item': item}
        self.table.query.return_value = {'Items': []}
        with patch.object(main, 'ensure_balanced_config', return_value=config):
            body = json.loads(main.get_balanced_life_period('2026-11')['body'])
        row = body['activities'][0]
        self.assertEqual(row['target'], 1)
        self.assertEqual(row['completed'], 2)
        self.assertEqual(row['manualAdjustment'], 1)
        self.assertEqual(row['totalRequired'], 2)
        self.assertEqual(row['remaining'], 0)

    def test_future_period_reconciliation_preserves_completed_and_manual_counts(self):
        key = main.balanced_month_key(main.balanced_today().strftime('%Y-%m'), 'walk')
        prior = {**key, 'activityId': 'walk', 'name': 'Old name', 'period': key['SK'].split('#')[2],
                 'target': 2, 'carryIn': 1, 'completed': 1, 'remaining': 5, 'manualAdjustment': 3}
        self.table.get_item.return_value = {'Item': prior}
        updated = {**prior, 'name': 'Renamed walk', 'target': 3, 'carryIn': 2, 'remaining': 7}
        self.table.update_item.return_value = {'Attributes': updated}
        result = main.get_or_create_balanced_period_item('month', prior['period'],
            {'id': 'walk', 'name': 'Renamed walk', 'target': 3}, 2)
        self.assertEqual(result['remaining'], 7)
        self.assertEqual(result['completed'], 1)
        expression = self.table.update_item.call_args.kwargs['UpdateExpression']
        self.assertIn('remaining = remaining + :total_delta', expression)
        self.assertNotIn(':carry_delta + :target_delta', expression)
        values = self.table.update_item.call_args.kwargs['ExpressionAttributeValues']
        self.assertEqual(values[':total_delta'], 2)
        self.assertEqual(values[':carry'], 2)
        self.assertEqual(values[':target'], 3)

    def test_negative_manual_adjustment_has_floor_condition(self):
        key = main.balanced_month_key('2026-11', 'walk')
        self.table.get_item.return_value = {'Item': {**key, 'activityId': 'walk', 'period': '2026-11', 'remaining': 1}}
        self.table.update_item.return_value = {'Attributes': {'remaining': 0}}
        main.apply_balanced_life_action({'kind': 'month', 'period': '2026-11', 'activityId': 'walk', 'action': 'adjust', 'delta': -1})
        self.assertEqual(self.table.update_item.call_args.kwargs['ConditionExpression'], 'remaining >= :minimum')


if __name__ == '__main__':
    unittest.main()

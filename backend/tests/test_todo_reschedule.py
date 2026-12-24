import json
import os
import sys
import unittest
from unittest.mock import Mock, patch

os.environ.setdefault('TABLE_NAME', 'test-expenses')
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'functions'))
import main


class TodoRescheduleTests(unittest.TestCase):
    todo_id = '123e4567-e89b-12d3-a456-426614174000'

    def setUp(self):
        self.table = Mock()
        self.table.name = 'test-expenses'
        self.tx = Mock()
        self.patches = [
            patch.object(main, 'table', self.table),
            patch.object(main, 'dynamodb_client', self.tx),
        ]
        for item in self.patches:
            item.start()
        self.addCleanup(lambda: [item.stop() for item in reversed(self.patches)])
        key = main.todo_key('2026-12-21', self.todo_id)
        self.todo = {
            **key,
            'todoId': self.todo_id,
            'title': 'Evening walk',
            'owner': 'hubby',
            'date': '2026-12-21',
            'durationDays': 1,
            'status': 'open',
            'subtasks': [],
            'dailyStatuses': {},
            'createdAt': '2026-12-20T10:00:00+05:30',
            'updatedAt': '2026-12-20T10:00:00+05:30',
        }
        self.table.get_item.return_value = {'Item': self.todo}

    def test_move_updates_title_and_date_atomically_and_moves_daily_count(self):
        response = main.update_todo({
            'todoId': self.todo_id,
            'date': '2026-12-21',
            'newDate': '2027-01-03',
            'title': 'Dinner with wife',
        })
        body = json.loads(response['body'])

        self.assertEqual(body['todo']['date'], '2027-01-03')
        self.assertEqual(body['todo']['title'], 'Dinner with wife')
        self.assertEqual(body['todo']['owner'], 'hubby')
        operations = self.tx.transact_write_items.call_args.kwargs['TransactItems']
        self.assertEqual(len(operations), 4)
        self.assertEqual(
            operations[0]['Update']['ExpressionAttributeValues'][':limit'],
            {'N': str(main.TODO_DAILY_LIMIT)}
        )
        self.assertEqual(
            operations[1]['Update']['Key']['SK'],
            main.serializer.serialize('TODOCOUNT#2026-12-21#hubby')
        )
        self.assertEqual(
            operations[2]['Put']['Item']['SK'],
            main.serializer.serialize(f'TODO#2027-01-03#{self.todo_id}')
        )
        self.assertEqual(
            operations[3]['Delete']['Key']['SK'],
            main.serializer.serialize(f'TODO#2026-12-21#{self.todo_id}')
        )

    def test_title_edit_on_same_date_does_not_change_daily_counts(self):
        self.table.update_item.return_value = {'Attributes': {**self.todo, 'title': 'Read together'}}
        response = main.update_todo({
            'todoId': self.todo_id,
            'date': '2026-12-21',
            'title': 'Read together',
        })
        body = json.loads(response['body'])

        self.assertEqual(body['todo']['title'], 'Read together')
        self.tx.transact_write_items.assert_not_called()
        self.table.update_item.assert_called_once()

    def test_completed_and_multiday_tasks_cannot_be_moved(self):
        for changes, update in [
            ({'status': 'completed'}, {'newDate': '2027-01-03'}),
            ({'durationDays': 2}, {'newDate': '2027-01-03'}),
        ]:
            with self.subTest(changes=changes):
                self.table.get_item.return_value = {'Item': {**self.todo, **changes}}
                with self.assertRaises((ValueError, main.TodoConflictError)):
                    main.update_todo({
                        'todoId': self.todo_id,
                        'date': '2026-12-21',
                        **update,
                    })
        self.tx.transact_write_items.assert_not_called()

    def test_balanced_life_experience_is_marked_on_hubby_todo(self):
        response = main.add_todo({
            'title': 'Evening walk',
            'owner': 'hubby',
            'date': '2027-01-03',
            'durationDays': 1,
            'balancedLifeExperience': True,
            'balancedLifeActivityId': 'evening-walk',
        })

        body = json.loads(response['body'])
        self.assertTrue(body['todo']['balancedLifeExperience'])
        self.assertEqual(body['todo']['balancedLifeActivityId'], 'evening-walk')
        item = self.tx.transact_write_items.call_args.kwargs['TransactItems'][-1]['Put']['Item']
        self.assertEqual(item['balancedLifeExperience'], {'BOOL': True})
        self.assertEqual(item['balancedLifeActivityId'], {'S': 'evening-walk'})

    def test_balanced_life_experience_must_be_single_day_hubby_todo(self):
        for changes in [
            {'owner': 'wifey'},
            {'durationDays': 2},
            {'balancedLifeExperience': 'true'},
        ]:
            with self.subTest(changes=changes):
                with self.assertRaises(ValueError):
                    main.add_todo({
                        'title': 'Evening walk',
                        'owner': 'hubby',
                        'date': '2027-01-03',
                        'durationDays': 1,
                        'balancedLifeExperience': True,
                        **changes,
                    })


    def test_balanced_life_delete_cannot_remove_an_unmarked_todo(self):
        with self.assertRaises(ValueError):
            main.delete_todo({
                'todoId': self.todo_id,
                'date': '2026-12-21',
                'owner': 'hubby',
                'balancedLifeExperience': True,
            })

        self.tx.transact_write_items.assert_not_called()

    def test_balanced_life_delete_removes_a_marked_todo(self):
        self.table.get_item.return_value = {
            'Item': {**self.todo, 'balancedLifeExperience': True}
        }

        response = main.delete_todo({
            'todoId': self.todo_id,
            'date': '2026-12-21',
            'owner': 'hubby',
            'balancedLifeExperience': True,
        })

        self.assertEqual(json.loads(response['body'])['message'], 'Todo deleted')
        self.tx.transact_write_items.assert_called_once()


if __name__ == '__main__':
    unittest.main()

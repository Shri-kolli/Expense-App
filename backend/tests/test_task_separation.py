import json
import os
import sys
import unittest
from unittest.mock import Mock, patch

os.environ.setdefault('TABLE_NAME', 'test-expenses')
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'functions'))
import main


class TaskSeparationTests(unittest.TestCase):
    def test_household_todo_response_excludes_salary_owners(self):
        tasks = [
            {'owner': 'hubby', 'todoId': 'h1', 'date': '2026-11-30'},
            {'owner': 'wifey', 'todoId': 'w1', 'date': '2026-11-30'},
            {'owner': 'driver', 'todoId': 'd1', 'date': '2026-11-30'},
        ]
        with patch.object(main, 'query_todos', return_value=tasks):
            body = json.loads(main.get_todos(todo_date='2026-11-30')['body'])
        self.assertEqual([task['owner'] for task in body['todos']], ['hubby', 'wifey'])

    def test_household_add_rejects_driver_owner(self):
        with self.assertRaisesRegex(ValueError, 'hubby or wifey'):
            main.add_todo({'title': 'Driver errand', 'date': '2026-11-30', 'owner': 'driver'})

    def test_prabhu_salary_sheet_accepts_live_hyphenated_business_name(self):
        category = {'categoryId': 'prabhu', 'name': 'Prabhu', 'type': 'expense', 'businessId': 'farm'}
        business = {'categoryId': 'farm', 'name': 'Bhutanal-Farm', 'type': 'business'}
        with patch.object(main, 'table') as table:
            table.get_item.side_effect = lambda Key: {'Item': category if Key['SK'] == 'CATEGORY#prabhu' else business}
            self.assertIs(main.salary_tasks_category('prabhu'), category)

    def test_people_task_registration_creates_independent_person_record(self):
        category = {'categoryId': 'gardener', 'name': 'Gardening', 'type': 'expense'}
        with patch.object(main, 'table') as table:
            table.get_item.return_value = {'Item': category}
            table.query.return_value = {'Items': []}
            body = json.loads(main.add_people_task_person({'name': 'Gardener', 'categoryId': 'gardener'})['body'])
            self.assertEqual(body['person']['SK'], 'BALANCED#PEOPLE#gardener')
            table.put_item.assert_called_once()

    def test_people_task_registration_rejects_duplicate_names(self):
        category = {'categoryId': 'gardener-2', 'name': 'Gardening', 'type': 'expense'}
        with patch.object(main, 'table') as table:
            table.get_item.return_value = {'Item': category}
            table.query.return_value = {'Items': [{'name': 'Gardener'}]}
            with self.assertRaisesRegex(ValueError, 'already has a task list'):
                main.add_people_task_person({'name': 'Gardener', 'categoryId': 'gardener-2'})
            table.put_item.assert_not_called()


if __name__ == '__main__':
    unittest.main()

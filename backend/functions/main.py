import json
import os
import boto3
import calendar
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from boto3.dynamodb.conditions import Key
from boto3.dynamodb.types import TypeSerializer
from botocore.exceptions import ClientError
import uuid
from reward_config import TODO_REWARD_PER_DAY

# Initialize DynamoDB
dynamodb = boto3.resource('dynamodb')
dynamodb_client = boto3.client('dynamodb')
table = dynamodb.Table(os.environ['TABLE_NAME'])
USER_ID = os.environ.get('USER_ID', 'user001')
TODO_OWNERS = {'hubby', 'wifey'}
REPEAT_TODO_OWNERS = {'hubby', 'wifey'}
TODO_DAILY_LIMIT = 6
REPEAT_TODO_MINIMUM = 5
REPEAT_DAYS = ('mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun')
TODO_OVERRIDE_PIN = os.environ.get('TODO_OVERRIDE_PIN', '4146')
BALANCED_LIFE_PIN_PARAMETER = os.environ.get('BALANCED_LIFE_PIN_PARAMETER', '/expense-tracker/balanced-life-pin')
ssm = boto3.client('ssm')
TODO_OVERRIDE_CUTOFF_HOUR = 11
serializer = TypeSerializer()

class TodoConflictError(Exception):
    """A task changed concurrently or its daily limit has been reached."""

DEFAULT_BALANCED_MONTHLY = [
    ('shopping-mom', 'Shopping with Mom', 1),
    ('shopping-wife', 'Shopping with Wife (just us)', 1),
    ('movie-mom', 'Movie with Mom', 1),
    ('movie-wife', 'Movie with Wife (just us)', 1),
    ('temple-mom', 'Temple visit with Mom', 1),
    ('long-drive', 'Long drive', 1),
    ('romantic-date-wife', 'Romantic date with Wife', 1),
    ('dinner-date-wife', 'Dinner date with Wife', 3),
    ('dinner-mom', 'Dinner with Mom', 1),
    ('breakfast-outside', 'Breakfast outside', 2),
]
DEFAULT_BALANCED_ANNUAL = [
    ('international-trip', 'International trip', 1),
    ('short-trip-mom', 'Short trip with Mom', 1),
    ('short-trip-couple', 'Short trip as a couple (just us)', 1),
    ('long-couple-holiday', 'Long couple local holiday', 1),
]

def balanced_today():
    return datetime.now(timezone(timedelta(hours=5, minutes=30))).date()

def balanced_key(suffix):
    return {'PK': f'USER#{USER_ID}', 'SK': f'BALANCED#{suffix}'}

def balanced_month_key(period, activity_id):
    return balanced_key(f'MONTH#{period}#ACT#{activity_id}')

def balanced_annual_key(period, activity_id):
    return balanced_key(f'YEAR#{period}#ACT#{activity_id}')

def ensure_balanced_config():
    key = balanced_key('CONFIG')
    existing = table.get_item(Key=key, ConsistentRead=True).get('Item')
    if existing:
        return existing
    current_month = balanced_today().strftime('%Y-%m')
    current_year = current_month[:4]
    config = {
        **key,
        'monthly': [{'id': activity_id, 'name': name, 'target': target, 'effectiveMonth': current_month, 'archived': False}
                    for activity_id, name, target in DEFAULT_BALANCED_MONTHLY],
        'annual': [{'id': activity_id, 'name': name, 'target': target, 'effectiveYear': current_year, 'archived': False}
                   for activity_id, name, target in DEFAULT_BALANCED_ANNUAL],
        'initializedAt': datetime.now(timezone.utc).isoformat(),
        'configVersion': 1
    }
    try:
        table.put_item(Item=config, ConditionExpression='attribute_not_exists(PK)')
        return config
    except ClientError as error:
        if error.response.get('Error', {}).get('Code') != 'ConditionalCheckFailedException':
            raise
        return table.get_item(Key=key, ConsistentRead=True)['Item']

def require_balanced_life_pin(pin):
    if not isinstance(pin, str) or len(pin) != 6 or not pin.isdigit():
        raise ValueError('Enter the six-digit Balanced Life password')
    parameter = ssm.get_parameter(Name=BALANCED_LIFE_PIN_PARAMETER, WithDecryption=True)['Parameter']['Value']
    import hmac
    if not hmac.compare_digest(pin, parameter):
        raise ValueError('Incorrect Balanced Life password')

def unlock_balanced_life(body):
    require_balanced_life_pin(body.get('pin'))
    ensure_balanced_config()
    return cors_response(200, {'unlocked': True, 'expiresInSeconds': 900})

def validate_balanced_period(period, kind):
    if kind == 'month':
        return validate_todo_month(period)
    if kind == 'year' and isinstance(period, str) and len(period) == 4 and period.isdigit() and 2000 <= int(period) <= 2100:
        return period
    raise ValueError('Choose a valid Balanced Life month or year')

def balanced_month_range(start, end):
    sy, sm = map(int, start.split('-'))
    ey, em = map(int, end.split('-'))
    count = (ey - sy) * 12 + em - sm
    if count < 0 or count > 600:
        raise ValueError('Balanced Life history is outside the supported period range')
    for index in range(count + 1):
        month = sm - 1 + index
        yield f'{sy + month // 12:04d}-{month % 12 + 1:02d}'

def balanced_activity_versions(config, kind, activity_id):
    key = 'monthly' if kind == 'month' else 'annual'
    period_key = 'effectiveMonth' if kind == 'month' else 'effectiveYear'
    return sorted((item for item in config.get(key, []) if item.get('id') == activity_id), key=lambda item: item.get(period_key, ''))

def get_or_create_balanced_period_item(kind, period, version, carry):
    key = balanced_month_key(period, version['id']) if kind == 'month' else balanced_annual_key(period, version['id'])
    existing = table.get_item(Key=key, ConsistentRead=True).get('Item')
    if existing:
        current = balanced_today().strftime('%Y-%m' if kind == 'month' else '%Y')
        if period >= current:
            old_carry = int(existing.get('carryIn', 0))
            old_target = int(existing.get('target', 0))
            new_carry = carry if kind == 'month' else 0
            new_target = int(version.get('target', 0))
            if (old_carry, old_target, existing.get('name')) != (new_carry, new_target, version['name']):
                total_delta = (new_carry - old_carry) + (new_target - old_target)
                existing = table.update_item(
                    Key=key,
                    UpdateExpression='SET carryIn = :carry, target = :target, #name = :name, remaining = remaining + :total_delta',
                    ExpressionAttributeNames={'#name': 'name'},
                    ExpressionAttributeValues={
                        ':carry': new_carry, ':target': new_target, ':name': version['name'],
                        ':total_delta': total_delta
                    }, ReturnValues='ALL_NEW'
                )['Attributes']
        return existing
    target = int(version.get('target', 0))
    item = {**key, 'activityId': version['id'], 'name': version['name'], 'target': target,
            'carryIn': carry if kind == 'month' else 0, 'completed': 0,
            'remaining': carry + target if kind == 'month' else target,
            'manualAdjustment': 0,
            'period': period, 'archived': False}
    try:
        table.put_item(Item=item, ConditionExpression='attribute_not_exists(PK)')
        return item
    except ClientError as error:
        if error.response.get('Error', {}).get('Code') != 'ConditionalCheckFailedException':
            raise
        return table.get_item(Key=key, ConsistentRead=True)['Item']

def get_balanced_life_period(period, kind='month'):
    period = validate_balanced_period(period, kind)
    config = ensure_balanced_config()
    activities = config.get('monthly' if kind == 'month' else 'annual', [])
    rows = []
    current_period = balanced_today().strftime('%Y-%m') if kind == 'month' else balanced_today().strftime('%Y')
    for activity_id in dict.fromkeys(item['id'] for item in activities):
        versions = balanced_activity_versions(config, kind, activity_id)
        if not versions:
            continue
        start = versions[0].get('effectiveMonth' if kind == 'month' else 'effectiveYear')
        if period < start:
            continue
        version_at_period = None
        previous_remaining = 0
        periods = balanced_month_range(start, period) if kind == 'month' else [str(y) for y in range(int(start), int(period) + 1)]
        for step in periods:
            version = next((v for v in reversed(versions) if v.get('effectiveMonth' if kind == 'month' else 'effectiveYear') <= step), None)
            if not version:
                continue
            if version.get('archived'):
                if step == period:
                    version_at_period = version
                continue
            record = get_or_create_balanced_period_item(kind, step, version, previous_remaining)
            if kind == 'month':
                previous_remaining = int(record.get('remaining', 0))
            if step == period:
                version_at_period = version
                rows.append({**record, 'carriedForward': int(record.get('carryIn', 0)),
                             'totalRequired': max(0, int(record.get('target', 0)) + int(record.get('carryIn', 0))
                                                  + int(record.get('manualAdjustment', 0)))})
        if version_at_period and version_at_period.get('archived') and period not in [r['period'] for r in rows if r['activityId'] == activity_id]:
            historical = table.get_item(Key=balanced_month_key(period, activity_id) if kind == 'month' else balanced_annual_key(period, activity_id), ConsistentRead=True).get('Item')
            if historical:
                rows.append({**historical, 'archived': True, 'carriedForward': historical.get('carryIn', 0),
                             'totalRequired': max(0, int(historical.get('target', 0)) + int(historical.get('carryIn', 0))
                                                  + int(historical.get('manualAdjustment', 0)))})
    period_key = 'effectiveMonth' if kind == 'month' else 'effectiveYear'
    definitions = []
    for activity_id in dict.fromkeys(item['id'] for item in activities):
        eligible = [item for item in balanced_activity_versions(config, kind, activity_id) if item.get(period_key, '') <= period]
        if eligible:
            definitions.append(eligible[-1])
    rows.sort(key=lambda row: (row.get('archived', False), row.get('name', '').casefold()))
    prefix = f'BALANCED#EVENT#'
    events = []
    response = table.query(KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with(prefix), ConsistentRead=True)
    items = list(response.get('Items', []))
    while response.get('LastEvaluatedKey'):
        response = table.query(KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with(prefix), ExclusiveStartKey=response['LastEvaluatedKey'], ConsistentRead=True)
        items.extend(response.get('Items', []))
    activity_names = {row['activityId']: row.get('name', 'Activity') for row in rows}
    events = []
    for item in items:
        if item.get('kind') != kind or item.get('period') != period or item.get('action') not in ('done', 'undo'):
            continue
        event_id = item.get('undoesEventId') if item.get('action') == 'undo' else item.get('eventId')
        events.append({'eventId': item.get('eventId'), 'activityId': item.get('activityId'),
                       'activityName': activity_names.get(item.get('activityId'), 'Archived activity'),
                       'period': item.get('period'), 'kind': kind, 'action': item.get('action'),
                       'occurredAt': item.get('occurredAt'), 'undoesEventId': event_id,
                       'comment': item.get('comment', '')})
    events.sort(key=lambda event: event.get('occurredAt') or '', reverse=True)
    return cors_response(200, {'kind': kind, 'period': period, 'activities': rows,
                               'currentPeriod': period == current_period, 'targetDefinitions': definitions,
                               'events': events})

def update_balanced_life_config(body):
    kind = body.get('kind')
    period = validate_balanced_period(body.get('effectivePeriod'), kind)
    activities = body.get('activities')
    if not isinstance(activities, list) or len(activities) > 100:
        raise ValueError('Balanced Life targets must be a list of at most 100 activities')
    config = ensure_balanced_config()
    key = 'monthly' if kind == 'month' else 'annual'
    period_key = 'effectiveMonth' if kind == 'month' else 'effectiveYear'
    by_id = {item['id']: item for item in config.get(key, [])}
    new_versions = []
    for item in activities:
        if not isinstance(item, dict) or not isinstance(item.get('id'), str):
            raise ValueError('Every activity needs an ID')
        name = item.get('name')
        target = item.get('target')
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 120:
            raise ValueError('Activity names must be 1 to 120 characters')
        if isinstance(target, bool) or not isinstance(target, int) or not 0 <= target <= 100:
            raise ValueError('Activity targets must be whole numbers from 0 to 100')
        activity_id = item['id']
        if any(value['id'] == activity_id for value in new_versions):
            raise ValueError('Activity IDs must be unique')
        versions = [v for v in config.get(key, []) if v.get('id') == activity_id]
        new_versions.append({'id': activity_id, 'name': name.strip(), 'target': target,
                             period_key: period, 'archived': bool(item.get('archived', False))})
    config[key] = [item for item in config.get(key, []) if not (item.get(period_key) == period and item['id'] in {v['id'] for v in new_versions})] + new_versions
    previous_version = config.get('configVersion', 1)
    config['configVersion'] = previous_version + 1
    try:
        table.put_item(Item=config, ConditionExpression='configVersion = :previous',
                       ExpressionAttributeValues={':previous': previous_version})
    except ClientError as error:
        if error.response.get('Error', {}).get('Code') == 'ConditionalCheckFailedException':
            raise TodoConflictError('Balanced Life targets changed elsewhere. Refresh and try again') from error
        raise
    return cors_response(200, {'saved': True})

def apply_balanced_life_action(body):
    kind = body.get('kind')
    period = validate_balanced_period(body.get('period'), kind)
    activity_id = body.get('activityId')
    action = body.get('action')
    record_key = balanced_month_key(period, activity_id) if kind == 'month' else balanced_annual_key(period, activity_id)
    record = table.get_item(Key=record_key, ConsistentRead=True).get('Item')
    if not record:
        raise ValueError('This activity period is not initialized; refresh and try again')
    if action == 'adjust':
        delta = body.get('delta')
        if isinstance(delta, bool) or not isinstance(delta, int) or delta == 0 or abs(delta) > 100:
            raise ValueError('Adjustment must be a whole number between -100 and 100')
        condition = 'remaining >= :minimum' if delta < 0 else 'attribute_exists(PK)'
        values = {':delta': delta}
        if delta < 0:
            values[':minimum'] = abs(delta)
        try:
            update = table.update_item(Key=record_key, UpdateExpression='SET remaining = remaining + :delta, manualAdjustment = if_not_exists(manualAdjustment, :zero) + :delta',
                                       ConditionExpression=condition,
                                       ExpressionAttributeValues={**values, ':zero': 0}, ReturnValues='ALL_NEW')
        except ClientError as error:
            if error.response.get('Error', {}).get('Code') == 'ConditionalCheckFailedException':
                raise TodoConflictError('The remaining count changed. Refresh and try again') from error
            raise
        return cors_response(200, {'activity': update['Attributes']})
    if action == 'undo':
        event_id = body.get('eventId')
        if not isinstance(event_id, str) or not event_id.strip():
            raise ValueError('The completion ID is missing. Refresh this month and try again.')
        print('Balanced Life undo requested: ' + json.dumps({
            'kind': kind, 'period': period, 'activityId': activity_id, 'eventId': event_id
        }))
    else:
        event_id = body.get('eventId') or str(uuid.uuid4())
    comment = body.get('comment', '')
    if not isinstance(comment, str) or len(comment.strip()) > 500:
        raise ValueError('Comments must be 500 characters or fewer')
    comment = comment.strip()
    event_key = balanced_key(f'EVENT#{event_id}')
    if action == 'done':
        existing_event = table.get_item(Key=event_key, ConsistentRead=True).get('Item')
        if existing_event and existing_event.get('SK') == event_key['SK']:
            if (existing_event.get('action'), existing_event.get('kind'), existing_event.get('period'), existing_event.get('activityId')) != ('done', kind, period, activity_id):
                raise TodoConflictError('This completion ID is already in use')
            fresh = table.get_item(Key=record_key, ConsistentRead=True)['Item']
            return cors_response(200, {'activity': fresh, 'eventId': event_id})
        try:
            dynamodb_client.transact_write_items(TransactItems=[
                {'Update': {'TableName': table.name, 'Key': {k: serializer.serialize(v) for k, v in record_key.items()},
                            'UpdateExpression': 'SET completed = completed + :one, remaining = remaining - :one',
                            'ConditionExpression': 'remaining > :zero',
                            'ExpressionAttributeValues': {':one': serializer.serialize(1), ':zero': serializer.serialize(0)}}},
                {'Put': {'TableName': table.name, 'Item': {k: serializer.serialize(v) for k, v in {**event_key, 'eventId': event_id, 'period': period, 'activityId': activity_id, 'kind': kind, 'action': 'done', 'occurredAt': datetime.now(timezone.utc).isoformat(), **({'comment': comment} if comment else {})}.items()},
                'ConditionExpression': 'attribute_not_exists(PK)'}}
            ])
        except ClientError as error:
            raise TodoConflictError('No remaining count is available, or this completion was already recorded') from error
    elif action == 'undo':
        completion_key = balanced_key(f'EVENT#{event_id}')
        completion = table.get_item(Key=completion_key, ConsistentRead=True).get('Item')
        if not completion:
            raise TodoConflictError('This completion record was not found. Refresh this month before retrying.')
        if (completion.get('action'), completion.get('kind'), completion.get('period'), completion.get('activityId')) != ('done', kind, period, activity_id):
            raise TodoConflictError('This completion belongs to a different activity or month. Refresh and select it again.')
        undo_key = balanced_key(f'EVENT#UNDO#{event_id}')
        existing_undo = table.get_item(Key=undo_key, ConsistentRead=True).get('Item')
        if existing_undo and existing_undo.get('SK') == undo_key['SK'] and existing_undo.get('undoesEventId') == event_id:
            fresh = table.get_item(Key=record_key, ConsistentRead=True)['Item']
            return cors_response(200, {'activity': fresh, 'eventId': None})
        undo_record = {**undo_key, 'kind': kind, 'period': period, 'activityId': activity_id,
                       'action': 'undo', 'undoesEventId': event_id, 'occurredAt': datetime.now(timezone.utc).isoformat()}
        try:
            dynamodb_client.transact_write_items(TransactItems=[
                {'ConditionCheck': {'TableName': table.name, 'Key': {k: serializer.serialize(v) for k, v in balanced_key(f'EVENT#{event_id}').items()},
                                    'ConditionExpression': 'attribute_exists(PK) AND #kind = :kind AND #period = :period AND activityId = :activity AND #action = :done',
                                    'ExpressionAttributeNames': {'#kind': 'kind', '#period': 'period', '#action': 'action'},
                                    'ExpressionAttributeValues': {':kind': serializer.serialize(kind), ':period': serializer.serialize(period),
                                                                  ':activity': serializer.serialize(activity_id), ':done': serializer.serialize('done')} }},
                {'Update': {'TableName': table.name, 'Key': {k: serializer.serialize(v) for k, v in record_key.items()},
                            'UpdateExpression': 'SET completed = completed - :one, remaining = remaining + :one',
                            'ConditionExpression': 'completed > :zero',
                            'ExpressionAttributeValues': {':one': serializer.serialize(1), ':zero': serializer.serialize(0)}}},
                {'Put': {'TableName': table.name, 'Item': {k: serializer.serialize(v) for k, v in undo_record.items()},
                         'ConditionExpression': 'attribute_not_exists(PK)'}}
            ])
        except ClientError as error:
            cancellation_reasons = error.response.get('CancellationReasons') or []
            print('Balanced Life undo transaction canceled: ' + json.dumps([
                {'code': reason.get('Code'), 'message': reason.get('Message')}
                for reason in cancellation_reasons
            ]))
            if len(cancellation_reasons) > 2 and cancellation_reasons[2].get('Code') == 'ConditionalCheckFailed':
                latest_undo = table.get_item(Key=undo_key, ConsistentRead=True).get('Item')
                if latest_undo and latest_undo.get('SK') == undo_key['SK'] and latest_undo.get('undoesEventId') == event_id:
                    fresh = table.get_item(Key=record_key, ConsistentRead=True)['Item']
                    return cors_response(200, {'activity': fresh, 'eventId': None})
                raise TodoConflictError('This completion was already reversed.') from error
            if len(cancellation_reasons) > 0 and cancellation_reasons[0].get('Code') == 'ConditionalCheckFailed':
                raise TodoConflictError('The original completion record no longer matches this activity or month.') from error
            if len(cancellation_reasons) > 1 and cancellation_reasons[1].get('Code') == 'ConditionalCheckFailed':
                raise TodoConflictError('The monthly completed count no longer includes an active completion. Refresh before retrying.') from error
            if error.response.get('Error', {}).get('Code') != 'TransactionCanceledException':
                raise
            raise TodoConflictError('DynamoDB rejected the undo transaction. Refresh and retry; no counts were changed.') from error
    else:
        raise ValueError('Choose a supported Balanced Life action')
    fresh = table.get_item(Key=record_key, ConsistentRead=True)['Item']
    return cors_response(200, {'activity': fresh, 'eventId': event_id if action == 'done' else None})

# Helper function to convert Decimal to float for JSON serialization
def decimal_default(obj):
    if isinstance(obj, Decimal):
        return float(obj)
    raise TypeError

def cors_response(status_code, body):
    """Helper function to create CORS-enabled responses"""
    return {
        'statusCode': status_code,
        'headers': {
            'Content-Type': 'application/json',
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'Content-Type,X-Api-Key',
            'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS'
        },
        'body': json.dumps(body, default=decimal_default)
    }

def lambda_handler(event, context):
    """Main Lambda handler"""
    log_event = event
    if ('/jewelry' in event.get('rawPath', '') or '/balanced-life' in event.get('rawPath', '')) and event.get('body'):
        log_event = {**event, 'body': '[REDACTED]'}
    print(f"Event: {json.dumps(log_event)}")

    # Handle OPTIONS requests for CORS
    if event.get('requestContext', {}).get('http', {}).get('method') == 'OPTIONS':
        return cors_response(200, {'message': 'OK'})

    # Parse route and method
    route_key = event.get('routeKey', '')
    raw_path = event.get('rawPath', '')
    method = event.get('requestContext', {}).get('http', {}).get('method', 'GET')

    # Parse body if present
    body = {}
    if event.get('body'):
        try:
            body = json.loads(event['body'])
        except:
            pass

    # Route handlers
    try:
        # Categories
        if '/categories' in raw_path:
            if method == 'GET':
                return get_categories()
            elif method == 'POST':
                return add_category(body)
            elif method == 'PUT':
                return update_category(body)
            elif method == 'DELETE':
                category_id = body.get('categoryId')
                return delete_category(category_id)

        # Business goals (separate from household Todo)
        elif '/business-goals' in raw_path:
            if method == 'GET':
                return get_business_goals()
            if method == 'PUT':
                return save_business_goals(body)

        elif '/salary-tasks' in raw_path:
            query = event.get('queryStringParameters') or {}
            if method == 'GET':
                return get_salary_tasks(query.get('categoryId'), query.get('date'))
            if method == 'POST':
                return add_salary_task(body)
            if method == 'PUT':
                return update_salary_task(body)
            if method == 'DELETE':
                return delete_salary_task(body)

        elif '/people-tasks/people' in raw_path:
            if method == 'GET':
                return get_people_task_people()
            if method == 'POST':
                return add_people_task_person(body)

        elif '/balanced-life' in raw_path:
            query = event.get('queryStringParameters') or {}
            if raw_path.endswith('/balanced-life/unlock') and method == 'POST':
                return unlock_balanced_life(body)
            if raw_path.endswith('/balanced-life/manage') and method == 'PUT':
                require_balanced_life_pin(body.get('pin'))
                return update_balanced_life_config(body)
            if raw_path.endswith('/balanced-life/action') and method == 'POST':
                require_balanced_life_pin(body.get('pin'))
                return apply_balanced_life_action(body)
            if raw_path.endswith('/balanced-life/read') and method == 'POST':
                require_balanced_life_pin(body.get('pin'))
                return get_balanced_life_period(body.get('period'), body.get('kind', 'month'))

        # Transactions
        elif '/transactions' in raw_path:
            if method == 'GET':
                query = event.get('queryStringParameters') or {}
                return get_transactions(
                    query.get('month'),
                    query.get('businessId'),
                    query.get('includeBusiness') == 'true'
                )
            elif method == 'POST':
                return add_transaction(body)
            elif method == 'PUT':
                return update_transaction(body)
            elif method == 'DELETE':
                transaction_id = body.get('transactionId')
                return delete_transaction(transaction_id)

        # Jewellery inventory
        elif '/jewelry' in raw_path:
            if raw_path.endswith('/jewelry/unlock') and method == 'POST':
                return unlock_jewelry(body)
            if raw_path.endswith('/jewelry'):
                if method == 'GET':
                    return get_jewelry_inventory()
                if method == 'PUT':
                    return save_jewelry_inventory(body)

        # Household todos
        elif '/todos' in raw_path:
            query = event.get('queryStringParameters') or {}
            if raw_path.endswith('/todos/reward') and method == 'GET':
                return get_todo_reward(query.get('month'))
            if raw_path.endswith('/todos/repeat/status') and method == 'PUT':
                return update_repeat_todo_status(body)
            if raw_path.endswith('/todos/overrides') and method == 'GET':
                return get_todo_overrides()
            if raw_path.endswith('/todos/repeat'):
                if method == 'GET':
                    if query.get('month'):
                        return get_repeat_todo_calendar(query.get('month'))
                    return get_repeat_todos(query.get('date'))
                if method == 'POST':
                    return add_repeat_todo(body)
                if method == 'PUT':
                    return update_repeat_todo(body)
                if method == 'DELETE':
                    return delete_repeat_todo(body)
            if raw_path.endswith('/todos/half-done') and method == 'POST':
                return mark_todo_half_done(body)
            if method == 'GET':
                return get_todos(query.get('date'), query.get('month'))
            if method == 'POST':
                return add_todo(body)
            if method == 'PUT':
                return update_todo(body)
            if method == 'DELETE':
                return delete_todo(body)

        # Monthly Summary
        elif '/summary' in raw_path:
            month = event.get('queryStringParameters', {}).get('month') if event.get('queryStringParameters') else None
            if not month:
                month = datetime.now().strftime('%Y-%m')
            if method == 'PUT':
                return update_monthly_carryover(month, body)
            return get_monthly_summary(month)

        # Initialize default data
        elif '/initialize' in raw_path:
            return initialize_default_data()

        else:
            return cors_response(404, {'error': 'Route not found'})

    except ValueError as e:
        return cors_response(400, {'error': str(e)})
    except TodoConflictError as e:
        return cors_response(409, {'error': str(e)})
    except Exception as e:
        print(f"Error: {str(e)}")
        return cors_response(500, {'error': str(e)})

# ============= TODO FUNCTIONS =============

def validate_jewelry_inventory(value):
    if not isinstance(value, dict):
        raise ValueError('Jewellery inventory must be an object')
    locations = value.get('locations')
    items = value.get('items')
    if not isinstance(locations, list) or not isinstance(items, list):
        raise ValueError('Jewellery items and locations must be lists')
    if len(locations) > 100 or len(items) > 500:
        raise ValueError('Jewellery inventory is too large')

    clean_locations = []
    location_ids = set()
    location_names = set()
    for location in locations:
        if not isinstance(location, dict):
            raise ValueError('Each jewellery location must be an object')
        location_id = location.get('id')
        name = location.get('name')
        if not isinstance(location_id, str) or not location_id.strip():
            raise ValueError('Each jewellery location needs an ID')
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 100:
            raise ValueError('Location names must be between 1 and 100 characters')
        if location_id in location_ids or name.strip().casefold() in location_names:
            raise ValueError('Jewellery location IDs and names must be unique')
        location_ids.add(location_id)
        location_names.add(name.strip().casefold())
        clean_locations.append({'id': location_id, 'name': name.strip()})

    clean_items = []
    item_ids = set()
    item_names = set()
    for item in items:
        if not isinstance(item, dict):
            raise ValueError('Each jewellery item must be an object')
        item_id = item.get('id')
        name = item.get('name')
        location_id = item.get('locationId', '')
        if not isinstance(item_id, str) or not item_id.strip():
            raise ValueError('Each jewellery item needs an ID')
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 160:
            raise ValueError('Jewellery names must be between 1 and 160 characters')
        category = item.get('category')
        if not isinstance(category, str) or category not in {'gold', 'silver', 'diamond'}:
            raise ValueError('Every jewellery item must be categorized as gold, silver, or diamond')
        amount = item.get('amount', '')
        if amount is None:
            amount = ''
        if isinstance(amount, bool) or not isinstance(amount, (str, int, float, Decimal)):
            raise ValueError('Jewellery weight or value must be a number')
        amount = str(amount).strip()
        if amount:
            try:
                parsed_amount = Decimal(amount)
            except InvalidOperation as error:
                raise ValueError('Jewellery weight or value must be a valid number') from error
            if not parsed_amount.is_finite() or parsed_amount < 0 or parsed_amount > Decimal('1000000000000'):
                raise ValueError('Jewellery weight or value must be between 0 and 1000000000000')
        if item_id in item_ids or name.strip().casefold() in item_names:
            raise ValueError('Jewellery item IDs and names must be unique')
        if not isinstance(location_id, str) or not location_id or location_id not in location_ids:
            raise ValueError('Select exactly one location for every jewellery item')
        item_ids.add(item_id)
        item_names.add(name.strip().casefold())
        clean_items.append({
            'id': item_id,
            'name': name.strip(),
            'locationId': location_id,
            'category': category,
            'amount': amount
        })

    return {'locations': clean_locations, 'items': clean_items}

def unlock_jewelry(body):
    if body.get('pin') != TODO_OVERRIDE_PIN:
        raise ValueError('Incorrect PIN')
    return cors_response(200, {'unlocked': True})

def get_jewelry_inventory():
    response = table.get_item(
        Key={'PK': f'USER#{USER_ID}', 'SK': 'JEWELRY#INVENTORY'}
    )
    item = response.get('Item', {})
    return cors_response(200, {
        'locations': item.get('locations', []),
        'items': item.get('items', [])
    })

def save_jewelry_inventory(body):
    if body.get('pin') != TODO_OVERRIDE_PIN:
        raise ValueError('Incorrect PIN')
    inventory = validate_jewelry_inventory(body.get('inventory'))
    table.put_item(Item={
        'PK': f'USER#{USER_ID}',
        'SK': 'JEWELRY#INVENTORY',
        **inventory,
        'updatedAt': datetime.now(timezone(timedelta(hours=5, minutes=30))).isoformat()
    })
    return cors_response(200, inventory)

def validate_todo_date(value):
    """Validate a calendar date and return it in YYYY-MM-DD format."""
    try:
        parsed = datetime.strptime(value, '%Y-%m-%d')
    except (TypeError, ValueError):
        raise ValueError('Todo date must be a valid YYYY-MM-DD date')
    if parsed.strftime('%Y-%m-%d') != value:
        raise ValueError('Todo date must be a valid YYYY-MM-DD date')
    return value

def validate_business_goal_week(value):
    """Validate a Monday date identifying a business-goal todo week."""
    week_start = validate_todo_date(value)
    if datetime.strptime(week_start, '%Y-%m-%d').weekday() != 0:
        raise ValueError('Business todo weeks must start on a Monday')
    return week_start

def validate_todo_month(value):
    """Validate a calendar month and return it in YYYY-MM format."""
    try:
        parsed = datetime.strptime(value, '%Y-%m')
    except (TypeError, ValueError):
        raise ValueError('Todo month must be a valid YYYY-MM month')
    if parsed.strftime('%Y-%m') != value:
        raise ValueError('Todo month must be a valid YYYY-MM month')
    return value

def validate_todo_duration(value):
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, Decimal))
        or value != int(value)
        or not 1 <= value <= 30
    ):
        raise ValueError('Todo duration must be between 1 and 30 days')
    return int(value)

def validate_todo_id(value):
    if not isinstance(value, str):
        raise ValueError('Todo ID is required')
    try:
        return str(uuid.UUID(value))
    except (ValueError, AttributeError):
        raise ValueError('Todo ID is invalid')

def validate_todo_title(value, label='Todo title'):
    if not isinstance(value, str):
        raise ValueError(f'{label} must be text')
    title = value.strip()
    if not title or len(title) > 160:
        raise ValueError(f'{label} must be between 1 and 160 characters')
    return title

def todo_key(todo_date, todo_id):
    return {'PK': f'USER#{USER_ID}', 'SK': f'TODO#{todo_date}#{todo_id}'}

def todo_end_date(todo):
    duration = validate_todo_duration(todo.get('durationDays', 1))
    start = datetime.strptime(todo['date'], '%Y-%m-%d')
    return (start + timedelta(days=duration - 1)).strftime('%Y-%m-%d')

def todo_dates(todo):
    start = datetime.strptime(todo['date'], '%Y-%m-%d')
    duration = validate_todo_duration(todo.get('durationDays', 1))
    return [
        (start + timedelta(days=offset)).strftime('%Y-%m-%d')
        for offset in range(duration)
    ]

def todos_for_month(month):
    first_of_month = datetime.strptime(validate_todo_month(month), '%Y-%m').date()
    last_day_previous_month = first_of_month - timedelta(days=1)
    previous_month = last_day_previous_month.strftime('%Y-%m')
    month_before_previous = (
        last_day_previous_month.replace(day=1) - timedelta(days=1)
    ).strftime('%Y-%m')
    items = (
        query_todos(f'TODO#{month_before_previous}-')
        + query_todos(f'TODO#{previous_month}-')
        + query_todos(f'TODO#{month}-')
    )
    month_end = (first_of_month.replace(day=calendar.monthrange(
        first_of_month.year, first_of_month.month
    )[1])).strftime('%Y-%m-%d')
    month_start = first_of_month.strftime('%Y-%m-%d')
    return [
        item for item in items
        if item.get('owner') in TODO_OWNERS and item['date'] <= month_end and todo_end_date(item) >= month_start
    ]

def repeat_todo_key(todo_id):
    return {'PK': f'USER#{USER_ID}', 'SK': f'REPEATTASK#{todo_id}'}

def repeat_todo_status_key(todo_date, todo_id):
    return {'PK': f'USER#{USER_ID}', 'SK': f'REPEATDONE#{todo_date}#{todo_id}'}

def serialize_item(item):
    return {name: serializer.serialize(value) for name, value in item.items()}

def todo_counter_key(todo_date, owner):
    return {
        'PK': serializer.serialize(f'USER#{USER_ID}'),
        'SK': serializer.serialize(f'TODOCOUNT#{todo_date}#{owner}')
    }

def reserve_todo_slot(todo_date, owner):
    return {
        'Update': {
            'TableName': table.name,
            'Key': todo_counter_key(todo_date, owner),
            'UpdateExpression': 'SET #taskCount = if_not_exists(#taskCount, :zero) + :one',
            'ConditionExpression': 'attribute_not_exists(#taskCount) OR #taskCount < :limit',
            'ExpressionAttributeNames': {'#taskCount': 'taskCount'},
            'ExpressionAttributeValues': {
                ':zero': {'N': '0'},
                ':one': {'N': '1'},
                ':limit': {'N': str(TODO_DAILY_LIMIT)}
            }
        }
    }

def transact_todo_write(operations, conflict_message):
    try:
        dynamodb_client.transact_write_items(TransactItems=operations)
    except ClientError as error:
        if error.response.get('Error', {}).get('Code') == 'TransactionCanceledException':
            raise TodoConflictError(conflict_message) from error
        raise

def query_todos(prefix):
    items = []
    query_args = {
        'KeyConditionExpression': Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with(prefix)
    }
    while True:
        response = table.query(**query_args)
        items.extend(response.get('Items', []))
        last_key = response.get('LastEvaluatedKey')
        if not last_key:
            break
        query_args['ExclusiveStartKey'] = last_key
    return items

def validate_repeat_days(value):
    if not isinstance(value, list) or not value:
        raise ValueError('Select at least one repeat day')
    if any(day not in REPEAT_DAYS for day in value) or len(set(value)) != len(value):
        raise ValueError('Repeat days must be unique weekdays')
    return [day for day in REPEAT_DAYS if day in value]

def repeat_version_for_date(task, task_date):
    for version in reversed(task.get('scheduleHistory', [])):
        if version['startsOn'] <= task_date and (
            version.get('endsOn') is None or task_date <= version['endsOn']
        ):
            return version
    return None

def repeat_version_matches_date(version, task_date):
    weekday = REPEAT_DAYS[datetime.strptime(task_date, '%Y-%m-%d').weekday()]
    return weekday in version['days']

def get_repeat_todos(todo_date):
    todo_date = validate_todo_date(todo_date)
    tasks = query_todos('REPEATTASK#')
    statuses = {
        item['repeatTaskId']: item
        for item in query_todos(f'REPEATDONE#{todo_date}#')
    }
    daily_tasks = []
    for task in tasks:
        if not task.get('active'):
            continue
        version = repeat_version_for_date(task, todo_date)
        if not version:
            continue
        scheduled = repeat_version_matches_date(version, todo_date)
        daily_tasks.append({
            'repeatTaskId': task['repeatTaskId'],
            'owner': task['owner'],
            'title': version['title'],
            'days': version['days'],
            'scheduledToday': scheduled,
            'status': 'completed' if statuses.get(task['repeatTaskId'], {}).get('completed') else 'open',
            'date': todo_date
        })
    daily_tasks.sort(
        key=lambda item: (
            item['owner'],
            not item['scheduledToday'],
            item['title'].casefold()
        )
    )
    return cors_response(200, {'date': todo_date, 'repeatTodos': daily_tasks})

def get_repeat_todo_calendar(month):
    month = validate_todo_month(month)
    tasks = query_todos('REPEATTASK#')
    completed_occurrences = {
        item['SK']
        for item in query_todos(f'REPEATDONE#{month}-')
        if item.get('completed')
    }
    year, month_number = (int(part) for part in month.split('-'))
    days_in_month = calendar.monthrange(year, month_number)[1]
    days = {}
    for day in range(1, days_in_month + 1):
        task_date = f'{month}-{day:02d}'
        scheduled = [
            task for task in tasks
            if task.get('active')
            and (version := repeat_version_for_date(task, task_date))
            and repeat_version_matches_date(version, task_date)
        ]
        completed = sum(
            repeat_todo_status_key(task_date, task['repeatTaskId'])['SK'] in completed_occurrences
            for task in scheduled
        )
        if scheduled:
            days[task_date] = {'total': len(scheduled), 'completed': completed}
    return cors_response(200, {'month': month, 'days': days})

def get_todos(todo_date=None, month=None):
    if todo_date:
        items = query_todos(f'TODO#{validate_todo_date(todo_date)}#')
    elif month:
        items = todos_for_month(month)
    else:
        raise ValueError('Provide a date or month to load todos')

    items = [item for item in items if item.get('owner') in TODO_OWNERS]
    items.sort(key=lambda item: (item.get('owner', ''), item.get('createdAt', '')))
    return cors_response(200, {'todos': items})

def get_todo_overrides():
    items = [item for item in query_todos('TODOOVERRIDE#') if item.get('owner') in TODO_OWNERS]
    items.sort(key=lambda item: item.get('createdAt', ''), reverse=True)
    return cors_response(200, {'overrides': items})

def get_todo_reward(month):
    month = validate_todo_month(month)
    items = todos_for_month(month)
    daily_owner_counts = {}
    for item in items:
        for task_date in todo_dates(item):
            if task_date[:7] != month:
                continue
            key = (task_date, item['owner'])
            counts = daily_owner_counts.setdefault(key, {'total': 0, 'completed': 0})
            counts['total'] += 1
            daily_done = item.get('dailyStatuses', {}).get(task_date, False)
            if daily_done or item.get('status') == 'completed':
                counts['completed'] += 1

    owner_rewards = {'hubby': Decimal('0'), 'wifey': Decimal('0')}
    regular_rewards = {'hubby': Decimal('0'), 'wifey': Decimal('0')}
    qualifying_days = {'hubby': 0, 'wifey': 0}
    for (_, owner), counts in daily_owner_counts.items():
        if owner not in regular_rewards:
            continue
        if counts['total'] >= 4:
            qualifying_days[owner] += 1
            regular_rewards[owner] += (
                TODO_REWARD_PER_DAY * counts['completed'] / counts['total']
            )

    repeat_rewards = {'hubby': Decimal('0'), 'wifey': Decimal('0')}
    qualifying_repeat_days = {'hubby': 0, 'wifey': 0}
    repeat_tasks = query_todos('REPEATTASK#')
    completed_repeat_occurrences = {
        item['SK']
        for item in query_todos(f'REPEATDONE#{month}-')
        if item.get('completed')
    }
    year, month_number = (int(part) for part in month.split('-'))
    days_in_month = calendar.monthrange(year, month_number)[1]
    repeat_daily_counts = {}
    for task in repeat_tasks:
        for day in range(1, days_in_month + 1):
            task_date = f'{month}-{day:02d}'
            version = repeat_version_for_date(task, task_date)
            if not version or not repeat_version_matches_date(version, task_date):
                continue
            counts = repeat_daily_counts.setdefault(
                (task_date, task['owner']), {'total': 0, 'completed': 0}
            )
            counts['total'] += 1
            if repeat_todo_status_key(task_date, task['repeatTaskId'])['SK'] in completed_repeat_occurrences:
                counts['completed'] += 1

    for (_, owner), counts in repeat_daily_counts.items():
        if counts['total'] >= REPEAT_TODO_MINIMUM:
            qualifying_repeat_days[owner] += 1
            repeat_rewards[owner] += (
                TODO_REWARD_PER_DAY * counts['completed'] / counts['total']
            )

    for owner in REPEAT_TODO_OWNERS:
        owner_rewards[owner] = regular_rewards[owner] + repeat_rewards[owner]

    return cors_response(200, {
        'month': month,
        'rewardPerDay': TODO_REWARD_PER_DAY,
        'minimumTasksPerPersonPerDay': 4,
        'minimumRepeatTasksPerPersonPerDay': REPEAT_TODO_MINIMUM,
        'regularRewards': regular_rewards,
        'repeatRewards': repeat_rewards,
        'qualifyingRepeatDays': qualifying_repeat_days,
        'rewards': owner_rewards,
        'qualifyingDays': qualifying_days,
        'totalReward': owner_rewards['hubby'] + owner_rewards['wifey']
    })

def add_repeat_todo(body):
    title = validate_todo_title(body.get('title'), 'Repeat task title')
    owner = body.get('owner')
    if owner not in REPEAT_TODO_OWNERS:
        raise ValueError('Repeat task owner must be hubby or wifey')
    days = validate_repeat_days(body.get('days'))
    start_date = validate_todo_date(body.get('date'))
    now = datetime.now().isoformat()
    repeat_task_id = str(uuid.uuid4())
    task = {
        **repeat_todo_key(repeat_task_id),
        'repeatTaskId': repeat_task_id,
        'owner': owner,
        'title': title,
        'days': days,
        'active': True,
        'scheduleHistory': [{
            'title': title,
            'days': days,
            'startsOn': start_date,
            'endsOn': None
        }],
        'createdAt': now,
        'updatedAt': now
    }
    table.put_item(
        Item=task,
        ConditionExpression='attribute_not_exists(PK) AND attribute_not_exists(SK)'
    )
    return cors_response(201, {'repeatTodo': task})

def update_repeat_todo(body):
    repeat_task_id = validate_todo_id(body.get('repeatTaskId'))
    effective_date = validate_todo_date(body.get('date'))
    title = validate_todo_title(body.get('title'), 'Repeat task title')
    days = validate_repeat_days(body.get('days'))
    key = repeat_todo_key(repeat_task_id)
    task = table.get_item(Key=key).get('Item')
    if not task or not task.get('active'):
        return cors_response(404, {'error': 'Repeat task not found'})

    history = task.get('scheduleHistory', [])
    if not history or effective_date < history[-1]['startsOn']:
        raise ValueError('Repeat task changes must take effect on or after its current schedule')
    current_version = {
        'title': title,
        'days': days,
        'startsOn': effective_date,
        'endsOn': None
    }
    if history[-1]['startsOn'] == effective_date:
        history[-1] = current_version
    else:
        history[-1]['endsOn'] = (
            datetime.strptime(effective_date, '%Y-%m-%d') - timedelta(days=1)
        ).strftime('%Y-%m-%d')
        history.append(current_version)

    now = datetime.now().isoformat()
    try:
        updated = table.update_item(
            Key=key,
            UpdateExpression='SET title = :title, days = :days, scheduleHistory = :history, updatedAt = :updated',
            ConditionExpression='attribute_exists(PK) AND #active = :true AND updatedAt = :previous',
            ExpressionAttributeNames={'#active': 'active'},
            ExpressionAttributeValues={
                ':title': title,
                ':days': days,
                ':history': history,
                ':updated': now,
                ':true': True,
                ':previous': task['updatedAt']
            },
            ReturnValues='ALL_NEW'
        )['Attributes']
    except ClientError as error:
        if error.response.get('Error', {}).get('Code') == 'ConditionalCheckFailedException':
            raise TodoConflictError('This repeat task changed. Refresh and try again') from error
        raise
    return cors_response(200, {'repeatTodo': updated})

def delete_repeat_todo(body):
    repeat_task_id = validate_todo_id(body.get('repeatTaskId'))
    effective_date = validate_todo_date(body.get('date'))
    key = repeat_todo_key(repeat_task_id)
    task = table.get_item(Key=key).get('Item')
    if not task or not task.get('active'):
        return cors_response(404, {'error': 'Repeat task not found'})

    history = task.get('scheduleHistory', [])
    if not history or effective_date < history[-1]['startsOn']:
        raise ValueError('Repeat task changes must take effect on or after its current schedule')
    history[-1]['endsOn'] = (
        datetime.strptime(effective_date, '%Y-%m-%d') - timedelta(days=1)
    ).strftime('%Y-%m-%d')
    now = datetime.now().isoformat()
    try:
        table.update_item(
            Key=key,
            UpdateExpression='SET #active = :false, scheduleHistory = :history, updatedAt = :updated',
            ConditionExpression='attribute_exists(PK) AND #active = :true AND updatedAt = :previous',
            ExpressionAttributeNames={'#active': 'active'},
            ExpressionAttributeValues={
                ':false': False,
                ':true': True,
                ':history': history,
                ':updated': now,
                ':previous': task['updatedAt']
            }
        )
    except ClientError as error:
        if error.response.get('Error', {}).get('Code') == 'ConditionalCheckFailedException':
            raise TodoConflictError('This repeat task changed. Refresh and try again') from error
        raise
    return cors_response(200, {'message': 'Repeat task removed'})

def update_repeat_todo_status(body):
    repeat_task_id = validate_todo_id(body.get('repeatTaskId'))
    todo_date = validate_todo_date(body.get('date'))
    completed = body.get('completed')
    if not isinstance(completed, bool):
        raise ValueError('Repeat task completion must be true or false')
    task = table.get_item(Key=repeat_todo_key(repeat_task_id)).get('Item')
    version = repeat_version_for_date(task or {}, todo_date)
    if not version or not repeat_version_matches_date(version, todo_date):
        return cors_response(404, {'error': 'Repeat task is not scheduled for this day'})

    key = repeat_todo_status_key(todo_date, repeat_task_id)
    if completed:
        table.put_item(Item={
            **key,
            'repeatTaskId': repeat_task_id,
            'date': todo_date,
            'completed': True,
            'updatedAt': datetime.now().isoformat()
        })
    else:
        table.delete_item(Key=key)
    return cors_response(200, {
        'repeatTaskId': repeat_task_id,
        'date': todo_date,
        'completed': completed
    })

def add_todo(body):
    title = validate_todo_title(body.get('title'))
    todo_date = validate_todo_date(body.get('date'))
    duration = validate_todo_duration(body.get('durationDays', 1))
    owner = body.get('owner')
    if owner not in TODO_OWNERS:
        raise ValueError('Todo owner must be hubby or wifey')
    balanced_life_experience = body.get('balancedLifeExperience', False)
    if not isinstance(balanced_life_experience, bool):
        raise ValueError('Balanced Life experience flag must be boolean')
    if balanced_life_experience and (owner != 'hubby' or duration != 1):
        raise ValueError('Balanced Life experiences must be single-day Hubby Todos')
    balanced_life_activity_id = body.get('balancedLifeActivityId')
    if balanced_life_activity_id is not None and (
        not isinstance(balanced_life_activity_id, str)
        or not balanced_life_activity_id.strip()
        or len(balanced_life_activity_id) > 128
    ):
        raise ValueError('Balanced Life activity ID is invalid')

    ist = timezone(timedelta(hours=5, minutes=30))
    ist_now = datetime.now(ist)
    is_same_day = todo_date == ist_now.strftime('%Y-%m-%d')
    override_pin = body.get('overridePin')
    override_used = False
    if is_same_day and (
        ist_now.hour > TODO_OVERRIDE_CUTOFF_HOUR
        or (ist_now.hour == TODO_OVERRIDE_CUTOFF_HOUR and ist_now.minute >= 0)
    ):
        if override_pin != TODO_OVERRIDE_PIN:
            raise TodoConflictError('Same-day todo targets cannot be added after 11:00 AM IST')
        override_used = True

    now = ist_now.isoformat()
    todo_id = str(uuid.uuid4())
    item = {
        **todo_key(todo_date, todo_id),
        'todoId': todo_id,
        'title': title,
        'owner': owner,
        'date': todo_date,
        'durationDays': duration,
        'status': 'open',
        'subtasks': [],
        'dailyStatuses': {},
        'createdAt': now,
        'updatedAt': now
    }
    if balanced_life_experience:
        item['balancedLifeExperience'] = True
        if balanced_life_activity_id:
            item['balancedLifeActivityId'] = balanced_life_activity_id
    operations = [
        reserve_todo_slot(task_date, owner)
        for task_date in todo_dates(item)
    ]
    operations.extend([
        {
            'Put': {
                'TableName': table.name,
                'Item': serialize_item(item),
                'ConditionExpression': 'attribute_not_exists(PK) AND attribute_not_exists(SK)'
            }
        }
    ])
    if override_used:
        override_id = str(uuid.uuid4())
        override_item = {
            'PK': f'USER#{USER_ID}',
            'SK': f'TODOOVERRIDE#{ist_now.strftime("%Y%m%d%H%M%S")}#{override_id}',
            'overrideId': override_id,
            'todoId': todo_id,
            'title': title,
            'owner': owner,
            'date': todo_date,
            'durationDays': duration,
            'createdAt': now
        }
        operations.append({
            'Put': {
                'TableName': table.name,
                'Item': serialize_item(override_item)
            }
        })
    transact_todo_write(
        operations,
        f'{owner.title()} already has {TODO_DAILY_LIMIT} tasks on one of those days'
    )
    return cors_response(201, {'todo': item})

def update_todo_duration(key, todo, duration):
    task_date = todo_end_date(todo)
    next_date = (
        datetime.strptime(task_date, '%Y-%m-%d') + timedelta(days=1)
    ).strftime('%Y-%m-%d')
    now = datetime.now().isoformat()
    operations = [reserve_todo_slot(next_date, todo['owner'])]
    operations.append({
        'Update': {
            'TableName': table.name,
            'Key': {name: serializer.serialize(value) for name, value in key.items()},
            'UpdateExpression': 'SET durationDays = :duration, updatedAt = :updated',
            'ConditionExpression': (
                'attribute_exists(PK) AND updatedAt = :previous '
                'AND (attribute_not_exists(#status) OR #status = :open)'
            ),
            'ExpressionAttributeNames': {'#status': 'status'},
            'ExpressionAttributeValues': {
                ':duration': {'N': str(duration + 1)},
                ':updated': {'S': now},
                ':previous': {'S': todo['updatedAt']},
                ':open': {'S': 'open'}
            }
        }
    })
    transact_todo_write(
        operations,
        'This todo changed, is already completed, or the added day has reached its daily limit'
    )
    updated = {**todo, 'durationDays': duration + 1, 'updatedAt': now}
    return cors_response(200, {'todo': updated})

def update_todo_daily_status(todo, key, day_date, done):
    day_date = validate_todo_date(day_date)
    if day_date not in todo_dates(todo):
        raise ValueError('The selected date is outside this todo’s scheduled days')
    if not isinstance(done, bool):
        raise ValueError('Daily completion must be true or false')
    if todo.get('status') == 'completed':
        raise TodoConflictError('Reopen the completed task before changing daily progress')

    daily_statuses = dict(todo.get('dailyStatuses') or {})
    if done:
        daily_statuses[day_date] = True
    else:
        daily_statuses.pop(day_date, None)
    now = datetime.now().isoformat()
    try:
        updated = table.update_item(
            Key=key,
            UpdateExpression='SET dailyStatuses = :statuses, updatedAt = :updated',
            ConditionExpression='attribute_exists(PK) AND updatedAt = :previous',
            ExpressionAttributeValues={
                ':statuses': daily_statuses,
                ':updated': now,
                ':previous': todo['updatedAt']
            },
            ReturnValues='ALL_NEW'
        )['Attributes']
    except ClientError as error:
        if error.response.get('Error', {}).get('Code') == 'ConditionalCheckFailedException':
            raise TodoConflictError('This todo changed. Refresh and try again') from error
        raise
    return cors_response(200, {'todo': updated})

def update_todo_details(todo_date, todo_id, todo, title, new_date, override_pin=None):
    if validate_todo_duration(todo.get('durationDays', 1)) != 1:
        raise ValueError('Only single-day todos can be edited or rescheduled')
    if todo.get('status') != 'open':
        raise TodoConflictError('Only an open todo can be edited or rescheduled')
    if todo.get('owner') not in TODO_OWNERS:
        raise ValueError('Todo owner must be hubby or wifey')

    now = datetime.now().isoformat()
    old_key = todo_key(todo_date, todo_id)
    if new_date == todo_date:
        try:
            updated = table.update_item(
                Key=old_key,
                UpdateExpression='SET #title = :title, updatedAt = :updated',
                ConditionExpression='attribute_exists(PK) AND updatedAt = :previous',
                ExpressionAttributeNames={'#title': 'title'},
                ExpressionAttributeValues={
                    ':title': title,
                    ':updated': now,
                    ':previous': todo['updatedAt']
                },
                ReturnValues='ALL_NEW'
            )['Attributes']
        except ClientError as error:
            if error.response.get('Error', {}).get('Code') == 'ConditionalCheckFailedException':
                raise TodoConflictError('This todo changed. Refresh and try again') from error
            raise
        return cors_response(200, {'todo': updated})

    ist = timezone(timedelta(hours=5, minutes=30))
    ist_now = datetime.now(ist)
    is_same_day = new_date == ist_now.strftime('%Y-%m-%d')
    override_used = is_same_day and (
        ist_now.hour > TODO_OVERRIDE_CUTOFF_HOUR
        or (ist_now.hour == TODO_OVERRIDE_CUTOFF_HOUR and ist_now.minute >= 0)
    )
    if override_used and override_pin != TODO_OVERRIDE_PIN:
        raise TodoConflictError('Same-day todo targets cannot be moved after 11:00 AM IST')

    moved = {
        **todo,
        **todo_key(new_date, todo_id),
        'title': title,
        'date': new_date,
        'updatedAt': now
    }
    operations = [
        reserve_todo_slot(new_date, todo['owner']),
        {
            'Update': {
                'TableName': table.name,
                'Key': todo_counter_key(todo_date, todo['owner']),
                'UpdateExpression': 'SET #taskCount = #taskCount - :one',
                'ConditionExpression': '#taskCount >= :one',
                'ExpressionAttributeNames': {'#taskCount': 'taskCount'},
                'ExpressionAttributeValues': {':one': {'N': '1'}}
            }
        },
        {
            'Put': {
                'TableName': table.name,
                'Item': serialize_item(moved),
                'ConditionExpression': 'attribute_not_exists(PK) AND attribute_not_exists(SK)'
            }
        },
        {
            'Delete': {
                'TableName': table.name,
                'Key': {name: serializer.serialize(value) for name, value in old_key.items()},
                'ConditionExpression': 'attribute_exists(PK) AND updatedAt = :previous',
                'ExpressionAttributeValues': {':previous': serializer.serialize(todo['updatedAt'])}
            }
        }
    ]
    if override_used:
        override_id = str(uuid.uuid4())
        override_item = {
            'PK': f'USER#{USER_ID}',
            'SK': f'TODOOVERRIDE#{ist_now.strftime("%Y%m%d%H%M%S")}#{override_id}',
            'overrideId': override_id,
            'todoId': todo_id,
            'title': title,
            'owner': todo['owner'],
            'date': new_date,
            'durationDays': 1,
            'createdAt': now
        }
        operations.append({
            'Put': {
                'TableName': table.name,
                'Item': serialize_item(override_item)
            }
        })

    transact_todo_write(
        operations,
        f'{todo["owner"].title()} already has {TODO_DAILY_LIMIT} tasks on that day, or this todo changed'
    )
    return cors_response(200, {'todo': moved})

def update_todo(body):
    todo_date = validate_todo_date(body.get('date'))
    todo_id = validate_todo_id(body.get('todoId'))
    key = todo_key(todo_date, todo_id)
    todo = table.get_item(Key=key).get('Item')
    if not todo:
        return cors_response(404, {'error': 'Todo not found'})
    duration = validate_todo_duration(todo.get('durationDays', 1))

    if 'title' in body or 'newDate' in body:
        title = validate_todo_title(body.get('title', todo.get('title')))
        new_date = validate_todo_date(body.get('newDate', todo_date))
        return update_todo_details(todo_date, todo_id, todo, title, new_date, body.get('overridePin'))

    if 'extendByDays' in body:
        if body['extendByDays'] != 1:
            raise ValueError('Todos can only be extended one day at a time')
        if duration == 1:
            raise ValueError('Single-day todos cannot be extended')
        if duration >= 30:
            raise ValueError('Beyond 30 days not allowed')
        if todo.get('status') != 'open':
            raise ValueError('Only an open todo can be extended')
        return update_todo_duration(key, todo, duration)

    if 'dayDate' in body:
        if duration == 1:
            raise ValueError('Daily progress is only available for multi-day todos')
        return update_todo_daily_status(todo, key, body['dayDate'], body.get('dayDone'))

    if 'status' in body and duration > 1:
        completion_date = validate_todo_date(body.get('completionDate'))
        if completion_date not in todo_dates(todo):
            raise ValueError('The selected date is outside this todo’s scheduled days')
        if body['status'] not in ('open', 'completed'):
            raise ValueError('Todo status must be open or completed')
        if body['status'] == todo.get('status'):
            return cors_response(200, {'todo': todo})
        now = datetime.now().isoformat()
        expression = (
            'SET #status = :status, updatedAt = :updated REMOVE completedOn'
            if body['status'] == 'open'
            else 'SET #status = :status, completedOn = :completionDate, updatedAt = :updated'
        )
        values = {
            ':status': body['status'],
            ':updated': now,
            ':previous': todo['updatedAt']
        }
        if body['status'] == 'completed':
            values[':completionDate'] = completion_date
        try:
            updated = table.update_item(
                Key=key,
                UpdateExpression=expression,
                ConditionExpression='attribute_exists(PK) AND updatedAt = :previous',
                ExpressionAttributeNames={'#status': 'status'},
                ExpressionAttributeValues=values,
                ReturnValues='ALL_NEW'
            )['Attributes']
        except ClientError as error:
            if error.response.get('Error', {}).get('Code') == 'ConditionalCheckFailedException':
                raise TodoConflictError('This todo changed. Refresh and try again') from error
            raise
        return cors_response(200, {'todo': updated})

    updates = []
    names = {}
    values = {}
    if 'status' in body:
        status = body['status']
        if status not in ('open', 'completed'):
            raise ValueError('Todo status must be open or completed')
        names['#status'] = 'status'
        values[':status'] = status
        updates.append('#status = :status')
    if 'subtasks' in body:
        subtasks = body['subtasks']
        if not isinstance(subtasks, list) or len(subtasks) > 5:
            raise ValueError('A todo can have up to 5 subtasks')
        validated_subtasks = []
        for subtask in subtasks:
            if not isinstance(subtask, dict):
                raise ValueError('Each subtask must be an object')
            text = validate_todo_title(subtask.get('text'), 'Subtask title')
            subtask_id = subtask.get('id')
            completed = subtask.get('completed')
            if not isinstance(subtask_id, str) or not subtask_id or len(subtask_id) > 64 or not isinstance(completed, bool):
                raise ValueError('Each subtask needs an ID, a title, and a completion state')
            validated_subtasks.append({
                'id': subtask_id,
                'text': text,
                'completed': completed
            })
        names['#subtasks'] = 'subtasks'
        values[':subtasks'] = validated_subtasks
        updates.append('#subtasks = :subtasks')
    if not updates:
        raise ValueError('Provide a todo status or subtasks to update')

    values[':updated'] = datetime.now().isoformat()
    updates.append('updatedAt = :updated')
    try:
        response = table.update_item(
            Key=key,
            UpdateExpression='SET ' + ', '.join(updates),
            ConditionExpression='attribute_exists(PK)',
            ExpressionAttributeNames=names,
            ExpressionAttributeValues=values,
            ReturnValues='ALL_NEW'
        )
    except ClientError as error:
        if error.response.get('Error', {}).get('Code') == 'ConditionalCheckFailedException':
            return cors_response(404, {'error': 'Todo not found'})
        raise
    return cors_response(200, {'todo': response['Attributes']})

def delete_todo(body):
    todo_date = validate_todo_date(body.get('date'))
    todo_id = validate_todo_id(body.get('todoId'))
    owner = body.get('owner')
    if owner not in TODO_OWNERS:
        raise ValueError('A valid todo owner is required')

    key = todo_key(todo_date, todo_id)
    existing = table.get_item(Key=key).get('Item')
    if not existing:
        return cors_response(404, {'error': 'Todo not found'})
    if existing.get('owner') != owner:
        raise ValueError('Todo owner does not match')
    if body.get('balancedLifeExperience') is True and existing.get('balancedLifeExperience') is not True:
        raise ValueError('This is not a Balanced Life experience Todo')

    operations = []
    for task_date in todo_dates(existing):
        operations.append({
            'Update': {
                'TableName': table.name,
                'Key': todo_counter_key(task_date, owner),
                'UpdateExpression': 'SET #taskCount = #taskCount - :one',
                'ConditionExpression': '#taskCount >= :one',
                'ExpressionAttributeNames': {'#taskCount': 'taskCount'},
                'ExpressionAttributeValues': {':one': {'N': '1'}}
            }
        })
    operations.extend([
        {
            'Delete': {
                'TableName': table.name,
                'Key': {name: serializer.serialize(value) for name, value in key.items()},
                'ConditionExpression': 'attribute_exists(PK) AND updatedAt = :previous',
                'ExpressionAttributeValues': {
                    ':previous': serializer.serialize(existing['updatedAt'])
                }
            }
        }
    ])
    transact_todo_write(
        operations,
        'This todo changed while it was being deleted. Refresh and try again'
    )
    return cors_response(200, {'message': 'Todo deleted'})

def mark_todo_half_done(body):
    todo_date = validate_todo_date(body.get('date'))
    continuation_date = validate_todo_date(body.get('continuationDate'))
    todo_id = validate_todo_id(body.get('todoId'))

    key = todo_key(todo_date, todo_id)
    original = table.get_item(Key=key).get('Item')
    if not original:
        return cors_response(404, {'error': 'Todo not found'})
    if validate_todo_duration(original.get('durationDays', 1)) > 1:
        raise ValueError('Multi-day todos cannot be marked half done')
    if original.get('status') != 'open':
        raise TodoConflictError('Only an open todo can be marked half done')

    continuation_title = validate_todo_title(body.get('continuationTitle'), 'Continuation title')

    now = datetime.now().isoformat()
    continuation_id = str(uuid.uuid4())
    continuation = {
        **todo_key(continuation_date, continuation_id),
        'todoId': continuation_id,
        'title': continuation_title,
        'owner': original['owner'],
        'date': continuation_date,
        'status': 'open',
        'subtasks': [],
        'continuationOf': todo_id,
        'createdAt': now,
        'updatedAt': now
    }
    operations = [
        {
            'Update': {
                'TableName': table.name,
                'Key': {name: serializer.serialize(value) for name, value in key.items()},
                'UpdateExpression': 'SET #status = :half, updatedAt = :updated, continuationTaskId = :continuation',
                'ConditionExpression': 'attribute_exists(PK) AND #status = :open',
                'ExpressionAttributeNames': {'#status': 'status'},
                'ExpressionAttributeValues': {
                    ':half': {'S': 'half_done'},
                    ':open': {'S': 'open'},
                    ':updated': {'S': now},
                    ':continuation': {'S': continuation_id}
                }
            }
        },
        reserve_todo_slot(continuation_date, original['owner']),
        {
            'Put': {
                'TableName': table.name,
                'Item': serialize_item(continuation),
                'ConditionExpression': 'attribute_not_exists(PK) AND attribute_not_exists(SK)'
            }
        }
    ]
    transact_todo_write(
        operations,
        f'{original["owner"].title()} already has {TODO_DAILY_LIMIT} tasks on the continuation date, or the original task changed'
    )
    return cors_response(200, {'todo': continuation, 'originalStatus': 'half_done'})

# ============= CATEGORY FUNCTIONS =============

def get_business_goals():
    """Return business goals grouped by the month they were created."""
    months = {}
    response = table.query(
        KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('BUSINESS_GOALS#')
    )
    for item in response.get('Items', []):
        months[item['month']] = item.get('businesses', {})
    while response.get('LastEvaluatedKey'):
        response = table.query(
            KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('BUSINESS_GOALS#'),
            ExclusiveStartKey=response['LastEvaluatedKey']
        )
        for item in response.get('Items', []):
            months[item['month']] = item.get('businesses', {})
    return cors_response(200, {'months': months})

def save_business_goals(body):
    month = validate_todo_month(body.get('month'))
    businesses = body.get('businesses')
    if not isinstance(businesses, dict) or len(businesses) > 100:
        raise ValueError('Business goals must be an object with at most 100 businesses')

    clean_businesses = {}
    for business_id, goals in businesses.items():
        if not isinstance(business_id, str) or not business_id.strip() or not isinstance(goals, dict):
            raise ValueError('Each business goal entry must identify a business')
        result = table.get_item(Key={'PK': f'USER#{USER_ID}', 'SK': f'CATEGORY#{business_id}'})
        if result.get('Item', {}).get('type') != 'business':
            raise ValueError('Select an existing business for each goal entry')

        goal_items = goals.get('goals', [])
        if not isinstance(goal_items, list) or len(goal_items) > 100:
            raise ValueError('Goals must be a list with at most 100 items')
        clean_goals = []
        seen_goal_ids = set()
        for goal in goal_items:
            if not isinstance(goal, dict):
                raise ValueError('Each goal must be an object')
            goal_id = goal.get('id')
            goal_text = goal.get('text')
            created_date = validate_todo_date(goal.get('createdDate', f'{month}-01'))
            default_target_date = f'{month}-{calendar.monthrange(int(month[:4]), int(month[5:7]))[1]:02d}'
            target_date = validate_todo_date(goal.get('targetDate', default_target_date))
            goal_status = goal.get('status', 'active')
            completed_at = goal.get('completedAt')
            extensions = goal.get('extensions', [])
            if not isinstance(goal_id, str) or not goal_id.strip() or len(goal_id) > 100:
                raise ValueError('Each goal needs an ID')
            if goal_id in seen_goal_ids:
                raise ValueError('Goal IDs must be unique')
            if not isinstance(goal_text, str) or not goal_text.strip() or len(goal_text.strip()) > 500:
                raise ValueError('Goal text must be between 1 and 500 characters')
            if target_date < created_date:
                raise ValueError('A goal target date cannot be before its start date')
            if goal_status not in ('active', 'completed'):
                raise ValueError('Goal status must be active or completed')
            if not isinstance(extensions, list) or len(extensions) > 50:
                raise ValueError('Goal extensions must be a list with at most 50 dates')
            clean_extensions = [validate_todo_date(date) for date in extensions]
            if completed_at is not None:
                completed_at = validate_todo_date(completed_at)
            seen_goal_ids.add(goal_id)

            todo_items = goal.get('todos', [])
            if not isinstance(todo_items, list) or len(todo_items) > 200:
                raise ValueError('Each goal may have at most 200 todos')
            clean_todos = []
            seen_todo_ids = set()
            for todo in todo_items:
                if not isinstance(todo, dict):
                    raise ValueError('Each business todo must be an object')
                todo_id = todo.get('id')
                todo_text = todo.get('text')
                week_start_value = todo.get('weekStart')
                if week_start_value is None and todo.get('date'):
                    todo_date = validate_todo_date(todo.get('date'))
                    todo_date_value = datetime.strptime(todo_date, '%Y-%m-%d')
                    week_start_value = (todo_date_value - timedelta(days=todo_date_value.weekday())).strftime('%Y-%m-%d')
                week_start = validate_business_goal_week(week_start_value)
                if not isinstance(todo_id, str) or not todo_id.strip() or len(todo_id) > 100:
                    raise ValueError('Each todo needs an ID')
                if todo_id in seen_todo_ids:
                    raise ValueError('Todo IDs must be unique within each goal')
                if not isinstance(todo_text, str) or not todo_text.strip() or len(todo_text.strip()) > 500:
                    raise ValueError('Todo text must be between 1 and 500 characters')
                if week_start > target_date:
                    raise ValueError('Business todo weeks must start on or before the goal target date')
                created_date_value = datetime.strptime(created_date, '%Y-%m-%d')
                created_week = (created_date_value - timedelta(days=created_date_value.weekday())).strftime('%Y-%m-%d')
                if week_start < created_week:
                    raise ValueError('Business todo weeks cannot be before the goal start date')
                done = todo.get('done', False)
                if not isinstance(done, bool):
                    raise ValueError('Todo completion must be true or false')
                seen_todo_ids.add(todo_id)
                carryover_weeks = todo.get('carryoverWeeks', [])
                if not isinstance(carryover_weeks, list) or len(carryover_weeks) > 600:
                    raise ValueError('Business task carryover history is invalid')
                clean_todos.append({
                    'id': todo_id,
                    'text': todo_text.strip(),
                    'weekStart': week_start,
                    'done': done,
                    'carryoverWeeks': sorted(set(validate_business_goal_week(week) for week in carryover_weeks))
                })
            clean_goal = {
                'id': goal_id,
                'text': goal_text.strip(),
                'createdDate': created_date,
                'targetDate': target_date,
                'status': goal_status,
                'extensions': clean_extensions,
                'todos': clean_todos
            }
            if completed_at is not None:
                clean_goal['completedAt'] = completed_at
            clean_goals.append(clean_goal)

        clean_businesses[business_id] = {'goals': clean_goals}

    table.put_item(Item={
        'PK': f'USER#{USER_ID}',
        'SK': f'BUSINESS_GOALS#{month}',
        'month': month,
        'businesses': clean_businesses,
        'updatedAt': datetime.now(timezone(timedelta(hours=5, minutes=30))).isoformat()
    })
    return cors_response(200, {'month': month, 'businesses': clean_businesses})

def salary_category_name_key(value):
    return ''.join(character for character in str(value or '').casefold() if character.isalnum())

def get_people_task_people():
    response = table.query(
        KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('BALANCED#PEOPLE#')
    )
    people = list(response.get('Items', []))
    while response.get('LastEvaluatedKey'):
        response = table.query(
            KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('BALANCED#PEOPLE#'),
            ExclusiveStartKey=response['LastEvaluatedKey']
        )
        people.extend(response.get('Items', []))
    return cors_response(200, {'people': people})

def add_people_task_person(body):
    name = validate_todo_title(body.get('name'), 'Person name')
    if len(name) > 80:
        raise ValueError('Person name must be 80 characters or fewer')
    category_id = body.get('categoryId')
    if not isinstance(category_id, str) or not category_id.strip():
        raise ValueError('Choose an expense entry for this person')
    category = table.get_item(Key={'PK': f'USER#{USER_ID}', 'SK': f'CATEGORY#{category_id}'}).get('Item')
    if not category or category.get('type') != 'expense':
        raise ValueError('People task lists must be associated with an expense entry')
    normalized_name = salary_category_name_key(name)
    if normalized_name in ('driver', 'prabhu'):
        raise ValueError('Driver and Prabhu already have their own task lists')
    existing_people = get_people_task_people()
    existing_people = json.loads(existing_people['body']).get('people', [])
    if any(salary_category_name_key(person.get('name')) == normalized_name for person in existing_people):
        raise ValueError('A person with this name already has a task list')
    if salary_category_name_key(category.get('name')) == 'salarydriver' or salary_category_name_key(category.get('name')) == 'prabhu':
        parent = table.get_item(Key={'PK': f'USER#{USER_ID}', 'SK': f"CATEGORY#{category.get('businessId') or ''}"}).get('Item') if category.get('businessId') else None
        if not parent or salary_category_name_key(parent.get('name')) != 'bhutanalfarm':
            raise ValueError('This expense entry is already assigned to a built-in person')
        raise ValueError('Prabhu already has an independent task list')
    person = {**balanced_key(f'PEOPLE#{category_id}'), 'personId': category_id, 'categoryId': category_id,
              'name': name, 'createdAt': datetime.now(timezone(timedelta(hours=5, minutes=30))).isoformat()}
    try:
        table.put_item(Item=person, ConditionExpression='attribute_not_exists(PK) AND attribute_not_exists(SK)')
    except ClientError as error:
        if error.response.get('Error', {}).get('Code') == 'ConditionalCheckFailedException':
            raise ValueError('This expense entry already has a person task list') from error
        raise
    return cors_response(201, {'person': person})

def salary_tasks_category(category_id):
    if not isinstance(category_id, str) or not category_id.strip():
        raise ValueError('Salary task category is required')
    category = table.get_item(Key={'PK': f'USER#{USER_ID}', 'SK': f'CATEGORY#{category_id}'}).get('Item')
    if not category or category.get('type') != 'expense':
        raise ValueError('Salary task sheets are only available for the configured expense entries')
    name = salary_category_name_key(category.get('name'))
    if name == 'salarydriver' and not category.get('businessId') and not category.get('parentCategoryId'):
        return category
    parent_id = category.get('businessId')
    if name == 'prabhu' and parent_id:
        parent = table.get_item(Key={'PK': f'USER#{USER_ID}', 'SK': f'CATEGORY#{parent_id}'}).get('Item')
        if parent and parent.get('type') == 'business' and salary_category_name_key(parent.get('name')) == 'bhutanalfarm':
            return category
    person = table.get_item(Key=balanced_key(f'PEOPLE#{category_id}'), ConsistentRead=True).get('Item')
    if person and person.get('categoryId') == category_id:
        return category
    raise ValueError('Salary task sheets are only available for Salary - Driver and Bhutanal Farm / Prabhu')

def salary_task_key(category_id, task_id, kind):
    return {'PK': f'USER#{USER_ID}', 'SK': f'SALARYTASK#{category_id}#{kind}#{task_id}'}

def salary_occurrence_key(category_id, task_id, task_date):
    return {'PK': f'USER#{USER_ID}', 'SK': f'SALARYTASKOCC#{category_id}#{task_date}#{task_id}'}

def salary_tasks_for_category(category_id):
    response = table.query(
        KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with(f'SALARYTASK#{category_id}#')
    )
    items = list(response.get('Items', []))
    while response.get('LastEvaluatedKey'):
        response = table.query(
            KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with(f'SALARYTASK#{category_id}#'),
            ExclusiveStartKey=response['LastEvaluatedKey']
        )
        items.extend(response.get('Items', []))
    return [item for item in items if not item.get('deleted', False)]

def salary_occurrences_for_category(category_id):
    response = table.query(
        KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with(f'SALARYTASKOCC#{category_id}#')
    )
    items = list(response.get('Items', []))
    while response.get('LastEvaluatedKey'):
        response = table.query(
            KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with(f'SALARYTASKOCC#{category_id}#'),
            ExclusiveStartKey=response['LastEvaluatedKey']
        )
        items.extend(response.get('Items', []))
    return items

def get_salary_tasks(category_id, task_date):
    salary_tasks_category(category_id)
    task_date = validate_todo_date(task_date)
    tasks = salary_tasks_for_category(category_id)
    occurrences = salary_occurrences_for_category(category_id)
    occurrence_by_key = {item['SK']: item for item in occurrences}
    now = datetime.now(timezone(timedelta(hours=5, minutes=30))).isoformat()
    selected = datetime.strptime(task_date, '%Y-%m-%d').date()
    for task in tasks:
        if task.get('taskType') != 'weekly' or not task.get('active', True):
            continue
        scheduled = set(task.get('days', []))
        first = datetime.strptime(task.get('startsOn', task.get('createdAt', task_date)[:10]), '%Y-%m-%d').date()
        for day_offset in range(max(0, (selected - first).days)):
            occurrence_day = first + timedelta(days=day_offset)
            weekday = REPEAT_DAYS[occurrence_day.weekday()]
            if weekday not in scheduled:
                continue
            later_scheduled = any(REPEAT_DAYS[index.weekday()] in scheduled for index in
                (occurrence_day + timedelta(days=offset) for offset in range(1, (selected - occurrence_day).days + 1)))
            if not later_scheduled:
                continue
            key = salary_occurrence_key(category_id, task['taskId'], occurrence_day.strftime('%Y-%m-%d'))
            if key['SK'] in occurrence_by_key:
                continue
            expired = {**key, 'categoryId': category_id, 'taskId': task['taskId'], 'taskType': 'weekly',
                       'taskTitle': task['title'], 'date': occurrence_day.strftime('%Y-%m-%d'),
                       'status': 'expired', 'occurredAt': now}
            try:
                table.put_item(Item=expired, ConditionExpression='attribute_not_exists(PK) AND attribute_not_exists(SK)')
                occurrence_by_key[key['SK']] = expired
            except ClientError as error:
                if error.response.get('Error', {}).get('Code') != 'ConditionalCheckFailedException':
                    raise
    one_time = [task for task in tasks if task.get('taskType') == 'once' and task.get('status') != 'completed']
    one_time_history = [task for task in tasks if task.get('taskType') == 'once' and task.get('status') == 'completed']
    schedules = [task for task in tasks if task.get('taskType') == 'weekly']
    weekly = [task for task in schedules if task.get('active', True) and REPEAT_DAYS[selected.weekday()] in task.get('days', [])]
    for task in weekly:
        key = salary_occurrence_key(category_id, task['taskId'], task_date)['SK']
        task['occurrenceStatus'] = occurrence_by_key.get(key, {}).get('status', 'pending')
    history = sorted(occurrence_by_key.values(), key=lambda item: (item.get('date', ''), item.get('occurredAt', '')), reverse=True)
    return cors_response(200, {'categoryId': category_id, 'date': task_date, 'oneTimeTasks': one_time,
                               'oneTimeHistory': one_time_history, 'weeklyTasks': weekly,
                               'weeklySchedules': schedules, 'history': history})

def add_salary_task(body):
    category_id = body.get('categoryId')
    salary_tasks_category(category_id)
    title = validate_todo_title(body.get('title'), 'Salary task title')
    task_type = body.get('taskType', 'once')
    if task_type not in ('once', 'weekly'):
        raise ValueError('Choose a one-time or weekly task')
    days = validate_repeat_days(body.get('days')) if task_type == 'weekly' else []
    task_id = str(uuid.uuid4())
    now = datetime.now(timezone(timedelta(hours=5, minutes=30)))
    task = {**salary_task_key(category_id, task_id, task_type.upper()), 'categoryId': category_id,
            'taskId': task_id, 'title': title, 'taskType': task_type, 'days': days,
            'status': 'pending', 'active': True, 'createdAt': now.isoformat(),
            'startsOn': now.date().isoformat(), 'updatedAt': now.isoformat()}
    table.put_item(Item=task, ConditionExpression='attribute_not_exists(PK) AND attribute_not_exists(SK)')
    return cors_response(201, {'task': task})

def update_salary_task(body):
    category_id = body.get('categoryId')
    task_id = body.get('taskId')
    salary_tasks_category(category_id)
    if not isinstance(task_id, str) or not task_id.strip():
        raise ValueError('Salary task ID is required')
    task = None
    task_key = None
    for kind in ('ONCE', 'WEEKLY'):
        candidate = salary_task_key(category_id, task_id, kind)
        task = table.get_item(Key=candidate).get('Item')
        if task:
            task_key = candidate
            break
    if not task or (not task.get('active', True) and body.get('action') != 'resume'):
        raise ValueError('Salary task was not found')
    action = body.get('action')
    now = datetime.now(timezone(timedelta(hours=5, minutes=30))).isoformat()
    if action in ('complete', 'reopen') and task['taskType'] == 'once':
        status = 'completed' if action == 'complete' else 'pending'
        updated = table.update_item(Key=task_key, UpdateExpression='SET #status = :status, updatedAt = :now',
            ConditionExpression='attribute_exists(PK)', ExpressionAttributeNames={'#status': 'status'},
            ExpressionAttributeValues={':status': status, ':now': now}, ReturnValues='ALL_NEW')['Attributes']
        return cors_response(200, {'task': updated})
    if action in ('complete-occurrence', 'reopen-occurrence') and task['taskType'] == 'weekly':
        task_date = validate_todo_date(body.get('date'))
        if REPEAT_DAYS[datetime.strptime(task_date, '%Y-%m-%d').weekday()] not in task.get('days', []):
            raise ValueError('This task is not scheduled for the selected weekday')
        occurrence_key = salary_occurrence_key(category_id, task_id, task_date)
        existing = table.get_item(Key=occurrence_key).get('Item')
        if existing and existing.get('status') == 'expired' and action == 'complete-occurrence':
            raise ValueError('This occurrence expired when its next scheduled day arrived')
        status = 'completed' if action == 'complete-occurrence' else 'pending'
        occurrence = {**occurrence_key, 'categoryId': category_id, 'taskId': task_id, 'taskType': 'weekly',
                      'taskTitle': task['title'], 'date': task_date, 'status': status, 'occurredAt': now}
        table.put_item(Item=occurrence)
        return cors_response(200, {'occurrence': occurrence})
    if action in ('pause', 'resume', 'delete'):
        active = action != 'delete' if action in ('pause', 'delete') else True
        expression = 'SET active = :active, updatedAt = :now'
        values = {':active': active, ':now': now}
        if action == 'delete':
            expression += ', deleted = :deleted'
            values[':deleted'] = True
        table.update_item(Key=task_key, UpdateExpression=expression, ExpressionAttributeValues=values)
        return cors_response(200, {'message': 'Salary task updated'})
    if action == 'edit':
        title = validate_todo_title(body.get('title'), 'Salary task title')
        days = validate_repeat_days(body.get('days')) if task['taskType'] == 'weekly' else []
        updated = table.update_item(Key=task_key, UpdateExpression='SET title = :title, days = :days, updatedAt = :now',
            ExpressionAttributeValues={':title': title, ':days': days, ':now': now}, ReturnValues='ALL_NEW')['Attributes']
        return cors_response(200, {'task': updated})
    raise ValueError('Choose a valid salary task action')

def delete_salary_task(body):
    body = {**body, 'action': 'delete'}
    return update_salary_task(body)

def get_categories():
    """Get all categories"""
    response = table.query(
        KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('CATEGORY#')
    )
    return cors_response(200, {'categories': response.get('Items', [])})

def add_category(body):
    """Add a new category"""
    category_type = body.get('type')
    if category_type not in ('income', 'expense', 'business'):
        raise ValueError('Category type must be income, expense, or business')

    category_id = str(uuid.uuid4())[:8]
    parent_category_id = body.get('parentCategoryId')
    business_id = validate_category_business(body, category_type, parent_category_id)
    budget = get_category_budget(body, category_type, parent_category_id)

    item = {
        'PK': f'USER#{USER_ID}',
        'SK': f'CATEGORY#{category_id}',
        'categoryId': category_id,
        'name': body['name'],
        'type': category_type,
        'monthlyLimit': budget.get('monthlyLimit', Decimal('0')),
        'icon': body.get('icon', '💰'),
        'color': body.get('color', '#4CAF50'),
        'createdAt': datetime.now().isoformat()
    }

    if parent_category_id:
        item.update({
            'parentCategoryId': parent_category_id,
            'budgetPeriod': budget['budgetPeriod'],
            'budgetAmount': budget['budgetAmount']
        })
    if business_id:
        item['businessId'] = business_id

    table.put_item(Item=item)
    return cors_response(200, {'message': 'Category added', 'category': item})

def get_category_budget(body, category_type, parent_category_id):
    """Validate a category budget and return its monthly equivalent."""
    if category_type in ('income', 'business'):
        return {'monthlyLimit': Decimal('0')}

    if parent_category_id:
        if category_type != 'expense' or body.get('businessId'):
            raise ValueError('Only personal expense categories can have subcategories')

        parent = table.get_item(
            Key={
                'PK': f'USER#{USER_ID}',
                'SK': f'CATEGORY#{parent_category_id}'
            }
        ).get('Item')
        if not parent or parent.get('type') != 'expense':
            raise ValueError('Select an existing expense category as the parent')
        if parent.get('parentCategoryId'):
            raise ValueError('Subcategories can only be one level deep')

        period = body.get('budgetPeriod')
        if period not in ('monthly', 'yearly'):
            raise ValueError('Subcategory budget period must be monthly or yearly')
        try:
            amount = Decimal(str(body.get('budgetAmount', 0)))
        except (InvalidOperation, TypeError):
            raise ValueError('Subcategory budget must be a valid amount')
        if not amount.is_finite() or amount <= 0:
            raise ValueError('Subcategories require a budget greater than zero')

        monthly_limit = amount / Decimal('12') if period == 'yearly' else amount
        return {
            'monthlyLimit': monthly_limit,
            'budgetPeriod': period,
            'budgetAmount': amount
        }

    try:
        monthly_limit = Decimal(str(body.get('monthlyLimit', 0)))
    except (InvalidOperation, TypeError):
        raise ValueError('Monthly limit must be a valid amount')
    if not monthly_limit.is_finite():
        raise ValueError('Monthly limit must be a finite amount')
    if monthly_limit < 0:
        raise ValueError('Monthly limit cannot be negative')
    return {'monthlyLimit': monthly_limit}

def validate_category_business(body, category_type, parent_category_id):
    """Validate a category's optional business ownership."""
    business_id = body.get('businessId')
    if category_type == 'business':
        if business_id or parent_category_id:
            raise ValueError('A business cannot belong to another business or category')
        return None
    if not business_id:
        return None
    if parent_category_id:
        raise ValueError('Business categories cannot be personal subcategories')
    if business_id == body.get('categoryId'):
        raise ValueError('A business cannot be its own category owner')

    business = table.get_item(
        Key={'PK': f'USER#{USER_ID}', 'SK': f'CATEGORY#{business_id}'}
    ).get('Item')
    if not business or business.get('type') != 'business':
        raise ValueError('Select an existing business')
    return business_id

def update_category(body):
    """Update an existing category"""
    category_id = body['categoryId']
    category_type = body.get('type')
    if category_type not in ('income', 'expense', 'business'):
        raise ValueError('Category type must be income, expense, or business')

    parent_category_id = body.get('parentCategoryId')
    business_id = validate_category_business(body, category_type, parent_category_id)
    budget = get_category_budget(body, category_type, parent_category_id)
    existing = table.get_item(
        Key={'PK': f'USER#{USER_ID}', 'SK': f'CATEGORY#{category_id}'}
    ).get('Item')
    if category_type == 'business' and existing and (
        existing.get('businessId') or existing.get('parentCategoryId')
    ):
        raise ValueError('Create a separate business instead of converting a category into a business')
    if parent_category_id == category_id:
        raise ValueError('A category cannot be its own parent')

    child_response = table.query(
        KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('CATEGORY#'),
        FilterExpression='parentCategoryId = :parent_id',
        ExpressionAttributeValues={':parent_id': category_id}
    )
    if child_response.get('Items') and (parent_category_id or category_type != 'expense'):
        raise ValueError('A category with subcategories must remain a top-level expense category')
    if existing and existing.get('type') == 'business' and category_type != 'business':
        business_child_response = table.query(
            KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('CATEGORY#'),
            FilterExpression='businessId = :business_id',
            ExpressionAttributeValues={':business_id': category_id}
        )
        business_transactions = table.query(
            KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('TRANSACTION#'),
            FilterExpression='businessId = :business_id',
            ExpressionAttributeValues={':business_id': category_id}
        )
        if business_child_response.get('Items') or business_transactions.get('Items'):
            raise ValueError('A business with categories or transactions must remain a business')
    if existing and (existing.get('businessId') or business_id) and (
        existing.get('businessId') != business_id or existing.get('type') != category_type
    ):
        category_transactions = table.query(
            KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('TRANSACTION#'),
            FilterExpression='categoryId = :category_id',
            ExpressionAttributeValues={':category_id': category_id}
        )
        if category_transactions.get('Items'):
            raise ValueError("Remove this category's transactions before changing its type or business")

    set_expressions = [
        '#n = :name',
        '#t = :type',
        'monthlyLimit = :limit',
        'icon = :icon',
        'color = :color'
    ]
    expr_attr_names = {'#n': 'name', '#t': 'type'}
    expr_attr_values = {
        ':name': body['name'],
        ':type': category_type,
        ':limit': budget.get('monthlyLimit', Decimal('0')),
        ':icon': body.get('icon', '💰'),
        ':color': body.get('color', '#4CAF50')
    }

    if parent_category_id:
        set_expressions.extend([
            'parentCategoryId = :parent_id',
            'budgetPeriod = :period',
            'budgetAmount = :amount'
        ])
        expr_attr_values.update({
            ':parent_id': parent_category_id,
            ':period': budget['budgetPeriod'],
            ':amount': budget['budgetAmount']
        })
    if business_id:
        set_expressions.append('businessId = :business_id')
        expr_attr_values[':business_id'] = business_id

    update_expr = 'SET ' + ', '.join(set_expressions)
    remove_expressions = []
    if not parent_category_id:
        remove_expressions.extend(['parentCategoryId', 'budgetPeriod', 'budgetAmount'])
    if not business_id:
        remove_expressions.append('businessId')
    if remove_expressions:
        update_expr += ' REMOVE ' + ', '.join(remove_expressions)

    table.update_item(
        Key={'PK': f'USER#{USER_ID}', 'SK': f'CATEGORY#{category_id}'},
        UpdateExpression=update_expr,
        ExpressionAttributeNames=expr_attr_names,
        ExpressionAttributeValues=expr_attr_values
    )

    return cors_response(200, {'message': 'Category updated'})

def delete_category(category_id):
    """Delete a category"""
    category = table.get_item(
        Key={'PK': f'USER#{USER_ID}', 'SK': f'CATEGORY#{category_id}'}
    ).get('Item')
    children = table.query(
        KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('CATEGORY#'),
        FilterExpression='parentCategoryId = :parent_id',
        ExpressionAttributeValues={':parent_id': category_id}
    ).get('Items', [])
    if category and category.get('type') == 'business':
        children += table.query(
            KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('CATEGORY#'),
            FilterExpression='businessId = :business_id',
            ExpressionAttributeValues={':business_id': category_id}
        ).get('Items', [])
        transactions = table.query(
            KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('TRANSACTION#'),
            FilterExpression='businessId = :business_id',
            ExpressionAttributeValues={':business_id': category_id}
        ).get('Items', [])
        if transactions:
            return cors_response(409, {'error': "Delete this business's transactions before deleting it"})
    if children:
        return cors_response(409, {'error': "Delete this category's subcategories before deleting the category"})

    table.delete_item(
        Key={'PK': f'USER#{USER_ID}', 'SK': f'CATEGORY#{category_id}'}
    )
    return cors_response(200, {'message': 'Category deleted'})

# ============= TRANSACTION FUNCTIONS =============

def validate_transaction_category(category_id, transaction_type, business_id=None):
    """Ensure transactions use a category in the correct personal or business ledger."""
    category = table.get_item(
        Key={'PK': f'USER#{USER_ID}', 'SK': f'CATEGORY#{category_id}'}
    ).get('Item')
    if not category or category.get('type') != transaction_type:
        raise ValueError('Select a category matching the transaction type')

    if business_id:
        business = table.get_item(
            Key={'PK': f'USER#{USER_ID}', 'SK': f'CATEGORY#{business_id}'}
        ).get('Item')
        if not business or business.get('type') != 'business' or category.get('businessId') != business_id:
            raise ValueError('Select a category belonging to this business')
    elif category.get('businessId') or category.get('type') == 'business':
        raise ValueError('Business categories must be used in the business ledger')

    return category

def get_transactions(month=None, business_id=None, include_business=False):
    """Get transactions, optionally filtered by month"""
    if month:
        # Query using GSI for specific month
        response = table.query(
            IndexName='GSI1',
            KeyConditionExpression=Key('GSI1PK').eq(f'USER#{USER_ID}#MONTH#{month}') & Key('GSI1SK').begins_with('TRANSACTION#')
        )
    else:
        # Get all transactions
        response = table.query(
            KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('TRANSACTION#')
        )

    transactions = response.get('Items', [])
    if business_id:
        transactions = [txn for txn in transactions if txn.get('businessId') == business_id]
    elif not include_business:
        transactions = [txn for txn in transactions if not txn.get('businessId')]
    # Sort by date descending
    transactions.sort(key=lambda x: x.get('date', ''), reverse=True)

    return cors_response(200, {'transactions': transactions})

def add_transaction(body):
    """Add a new transaction"""
    business_id = body.get('businessId')
    validate_transaction_category(body['categoryId'], body['type'], business_id)
    transaction_id = str(uuid.uuid4())[:8]
    timestamp = datetime.now().isoformat()
    date = body.get('date', datetime.now().strftime('%Y-%m-%d'))
    month = date[:7]  # Extract YYYY-MM

    item = {
        'PK': f'USER#{USER_ID}',
        'SK': f'TRANSACTION#{timestamp}#{transaction_id}',
        'GSI1PK': f'USER#{USER_ID}#MONTH#{month}',
        'GSI1SK': f'TRANSACTION#{timestamp}',
        'transactionId': transaction_id,
        'type': body['type'],  # 'income' or 'expense'
        'amount': Decimal(str(body['amount'])),
        'categoryId': body['categoryId'],
        'categoryName': body.get('categoryName', ''),
        'description': body.get('description', ''),
        'date': date,
        'month': month,
        'createdAt': timestamp
    }
    if business_id:
        item['businessId'] = business_id

    table.put_item(Item=item)

    # Update monthly summary
    update_monthly_summary(month)

    return cors_response(200, {'message': 'Transaction added', 'transaction': item})

def update_transaction(body):
    """Update an existing transaction"""
    transaction_id = body['transactionId']
    sk = body['SK']  # Need the full SK to update
    existing = table.get_item(
        Key={'PK': f'USER#{USER_ID}', 'SK': sk}
    ).get('Item')
    if not existing or existing.get('transactionId') != transaction_id:
        return cors_response(404, {'error': 'Transaction not found'})
    business_id = existing.get('businessId')
    if body.get('businessId') != business_id:
        raise ValueError('A transaction cannot be moved between personal and business ledgers')
    validate_transaction_category(body['categoryId'], existing['type'], business_id)

    date = validate_transaction_date(body.get('date', existing.get('date', datetime.now().strftime('%Y-%m-%d'))))
    month = date[:7]
    old_date = existing.get('date', date)
    old_month = existing.get('month', old_date[:7])
    # Preserve the original GSI sort key when it exists. It is independent of
    # the user-corrected transaction date and remains unique for this row.
    gsi_sort_key = existing.get('GSI1SK')
    if not gsi_sort_key:
        # Older rows may lack the index sort key; derive it from the table key.
        gsi_sort_key = f"TRANSACTION#{sk.split('#', 2)[1]}"
    update_expr = (
        "SET amount = :amount, categoryId = :catId, categoryName = :catName, "
        "description = :desc, #d = :date, #month = :month, "
        "GSI1PK = :month_pk, GSI1SK = :month_sk"
    )
    expr_attr_names = {'#d': 'date', '#month': 'month'}
    expr_attr_values = {
        ':amount': Decimal(str(body['amount'])),
        ':catId': body['categoryId'],
        ':catName': body.get('categoryName', ''),
        ':desc': body.get('description', ''),
        ':date': date,
        ':month': month,
        ':month_pk': f'USER#{USER_ID}#MONTH#{month}',
        ':month_sk': gsi_sort_key
    }

    table.update_item(
        Key={'PK': f'USER#{USER_ID}', 'SK': sk},
        UpdateExpression=update_expr,
        ExpressionAttributeNames=expr_attr_names,
        ExpressionAttributeValues=expr_attr_values
    )

    # Recalculate both months from strongly consistent base-table reads so a
    # date change is not affected by the GSI's eventual consistency.
    summary_updated = True
    try:
        update_monthly_summary(old_month, consistent_read=True)
        if old_month != month:
            update_monthly_summary(month, consistent_read=True)
    except Exception as error:
        summary_updated = False
        print(f'Transaction saved but monthly summary refresh failed: {type(error).__name__}: {error}')

    return cors_response(200, {
        'message': 'Transaction updated',
        'summaryUpdated': summary_updated
    })

def delete_transaction(transaction_id):
    """Delete a transaction"""
    # First get the transaction to find its SK
    response = table.query(
        KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('TRANSACTION#'),
        FilterExpression='transactionId = :tid',
        ExpressionAttributeValues={':tid': transaction_id}
    )

    if response['Items']:
        item = response['Items'][0]
        table.delete_item(
            Key={'PK': f'USER#{USER_ID}', 'SK': item['SK']}
        )

        # Update monthly summary
        month = item.get('month', datetime.now().strftime('%Y-%m'))
        update_monthly_summary(month)

        return cors_response(200, {'message': 'Transaction deleted'})

    return cors_response(404, {'error': 'Transaction not found'})

# ============= SUMMARY FUNCTIONS =============

def get_transactions_for_month_consistently(month):
    """Read transaction rows from the base table for an immediately consistent month summary."""
    transactions = []
    response = table.query(
        KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('TRANSACTION#'),
        ConsistentRead=True
    )
    transactions.extend(response.get('Items', []))
    while response.get('LastEvaluatedKey'):
        response = table.query(
            KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('TRANSACTION#'),
            ConsistentRead=True,
            ExclusiveStartKey=response['LastEvaluatedKey']
        )
        transactions.extend(response.get('Items', []))
    return [txn for txn in transactions if txn.get('date', '')[:7] == month]

def validate_transaction_date(value):
    try:
        parsed = datetime.strptime(value, '%Y-%m-%d')
    except (TypeError, ValueError):
        raise ValueError('Transaction date must be a valid YYYY-MM-DD date')
    if parsed.strftime('%Y-%m-%d') != value:
        raise ValueError('Transaction date must be a valid YYYY-MM-DD date')
    return value

def get_monthly_summary(month, consistent_read=False):
    """Get monthly summary with income, expenses, and carryover"""
    # Get all transactions for the month
    if consistent_read:
        transactions = get_transactions_for_month_consistently(month)
    else:
        response = table.query(
            IndexName='GSI1',
            KeyConditionExpression=Key('GSI1PK').eq(f'USER#{USER_ID}#MONTH#{month}') & Key('GSI1SK').begins_with('TRANSACTION#')
        )
        transactions = response.get('Items', [])

    # Get all categories to check limits
    categories_response = table.query(
        KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('CATEGORY#')
    )
    categories = {cat['categoryId']: cat for cat in categories_response.get('Items', [])}

    # Calculate totals
    total_income = Decimal('0')
    total_expense = Decimal('0')
    category_spending = {}

    for txn in transactions:
        if txn.get('businessId'):
            continue
        amount = txn.get('amount', Decimal('0'))
        category_id = txn.get('categoryId', 'unknown')

        if txn.get('type') == 'income':
            total_income += amount
        else:
            total_expense += amount
            if category_id not in category_spending:
                category_spending[category_id] = Decimal('0')
            category_spending[category_id] += amount

    # Get previous month carryover (only for categories with limits)
    prev_month = get_previous_month(month)
    prev_summary = get_summary_item(prev_month)
    existing_summary = get_summary_item(month)

    # Calculate category-level carryover
    # Only carry forward unused budget for categories WITH limits
    category_carryover = {}
    if prev_summary and prev_summary.get('categoryCarryover'):
        category_carryover = prev_summary.get('categoryCarryover', {})

    # Category-level manual carry-forward overrides are authoritative for this sheet.
    manual_category_carryover = existing_summary.get('categoryCarryoverFromPreviousManual') if existing_summary else None
    manual_carryover = existing_summary.get('carryoverFromPreviousManual') if existing_summary else None
    if manual_category_carryover is not None:
        category_carryover = {
            cat_id: Decimal(str(value))
            for cat_id, value in manual_category_carryover.items()
            if cat_id in categories and categories[cat_id].get('type') == 'expense'
            and Decimal(str(categories[cat_id].get('monthlyLimit', 0))) > 0
        }
        manual_carryover = sum(category_carryover.values(), Decimal('0'))
    elif manual_carryover is not None:
        # Preserve older total-only overrides until the user edits category amounts.
        manual_carryover = Decimal(str(manual_carryover))
        calculated_carryover = sum((Decimal(str(value)) for value in category_carryover.values()), Decimal('0'))
        if calculated_carryover:
            category_carryover = {
                cat_id: Decimal(str(value)) * manual_carryover / calculated_carryover
                for cat_id, value in category_carryover.items()
            }
        else:
            eligible = [cat_id for cat_id, cat in categories.items() if cat.get('type') == 'expense' and Decimal(str(cat.get('monthlyLimit', 0))) > 0]
            if eligible and manual_carryover:
                share = manual_carryover / Decimal(len(eligible))
                category_carryover = {cat_id: share for cat_id in eligible}
            else:
                category_carryover = {}

    # Calculate carryover for current month to next
    next_month_carryover = {}
    total_carryover_from_prev = Decimal('0')

    for cat_id, cat in categories.items():
        if cat.get('type') == 'expense' and cat.get('monthlyLimit', 0) > 0:
            limit = Decimal(str(cat.get('monthlyLimit', 0)))
            spent = category_spending.get(cat_id, Decimal('0'))
            prev_carryover = category_carryover.get(cat_id, Decimal('0'))

            # Available = limit + previous carryover - spent
            available = limit + prev_carryover - spent

            # Carry forward both positive (unused) and negative (overspent)
            # Positive = you saved money, adds to next month
            # Negative = you overspent, reduces next month's budget
            if available != 0:
                next_month_carryover[cat_id] = available

            # Add previous carryover to total
            total_carryover_from_prev += prev_carryover

    # Calculate overall balance
    current_balance = total_income - total_expense + total_carryover_from_prev
    total_next_carryover = sum(next_month_carryover.values())

    carryover_from_previous = manual_carryover if manual_carryover is not None else total_carryover_from_prev
    summary = {
        'month': month,
        'totalIncome': total_income,
        'totalExpense': total_expense,
        'categorySpending': category_spending,
        'categoryCarryover': next_month_carryover,  # Carryover per category
        'categoryCarryoverFromPrevious': category_carryover,
        'categoryCarryoverFromPreviousManual': manual_category_carryover,
        'carryoverFromPrevious': carryover_from_previous,
        'carryoverFromPreviousManual': manual_carryover,
        'carryoverToNext': total_next_carryover,
        'currentBalance': total_income - total_expense + carryover_from_previous
    }

    # Save summary to DynamoDB
    save_summary(summary)

    return cors_response(200, {'summary': summary})

def update_monthly_carryover(month, body):
    """Set persistent category-level carry-forward amounts for a monthly sheet."""
    try:
        datetime.strptime(month, '%Y-%m')
    except (TypeError, ValueError):
        raise ValueError('Month must be in YYYY-MM format')
    if 'categoryCarryoverFromPrevious' in body:
        raw_amounts = body.get('categoryCarryoverFromPrevious')
        if not isinstance(raw_amounts, dict) or len(raw_amounts) > 500:
            raise ValueError('Category carry-forward amounts are invalid')
        category_response = table.query(
            KeyConditionExpression=Key('PK').eq(f'USER#{USER_ID}') & Key('SK').begins_with('CATEGORY#')
        )
        eligible_ids = {
            category['categoryId']
            for category in category_response.get('Items', [])
            if category.get('type') == 'expense' and Decimal(str(category.get('monthlyLimit', 0))) > 0
        }
        if set(raw_amounts) - eligible_ids:
            raise ValueError('Carry-forward includes an unknown or unbudgeted expense category')
        amounts = {}
        for category_id, raw_amount in raw_amounts.items():
            if not isinstance(category_id, str) or isinstance(raw_amount, bool):
                raise ValueError('Category carry-forward must be a number')
            try:
                amount = Decimal(str(raw_amount))
            except (InvalidOperation, TypeError, ValueError):
                raise ValueError('Category carry-forward must be a number')
            if not amount.is_finite() or abs(amount) > Decimal('1000000000'):
                raise ValueError('Category carry-forward amount is invalid')
            amounts[category_id] = amount
        if sum((abs(amount) for amount in amounts.values()), Decimal('0')) > Decimal('1000000000'):
            raise ValueError('Total carry-forward amount is invalid')
        item = get_summary_item(month) or {'month': month}
        item['categoryCarryoverFromPreviousManual'] = amounts
        item['carryoverFromPreviousManual'] = sum(amounts.values(), Decimal('0'))
        save_summary(item)
        return get_monthly_summary(month)

    raw_amount = body.get('carryoverFromPrevious')
    if isinstance(raw_amount, bool):
        raise ValueError('Carry-forward must be a number')
    try:
        amount = Decimal(str(raw_amount))
    except (InvalidOperation, TypeError, ValueError):
        raise ValueError('Carry-forward must be a number')
    if not amount.is_finite() or abs(amount) > Decimal('1000000000'):
        raise ValueError('Carry-forward amount is invalid')
    item = get_summary_item(month) or {'month': month}
    item.pop('categoryCarryoverFromPreviousManual', None)
    item['carryoverFromPreviousManual'] = amount
    save_summary(item)
    return get_monthly_summary(month)

def update_monthly_summary(month, consistent_read=False):
    """Update monthly summary after transaction changes"""
    # Just call get_monthly_summary which recalculates and saves
    get_monthly_summary(month, consistent_read=consistent_read)

def get_summary_item(month):
    """Get saved summary from DynamoDB"""
    try:
        response = table.get_item(
            Key={'PK': f'USER#{USER_ID}', 'SK': f'SUMMARY#{month}'}
        )
        return response.get('Item')
    except:
        return None

def save_summary(summary):
    """Save summary to DynamoDB"""
    item = {
        'PK': f'USER#{USER_ID}',
        'SK': f'SUMMARY#{summary["month"]}',
        **summary,
        'updatedAt': datetime.now().isoformat()
    }
    table.put_item(Item=item)

def get_previous_month(month_str):
    """Get previous month in YYYY-MM format"""
    year, month = map(int, month_str.split('-'))
    if month == 1:
        return f"{year-1}-12"
    else:
        return f"{year}-{month-1:02d}"

# ============= INITIALIZATION =============

def initialize_default_data():
    """Initialize default categories based on user's spreadsheet"""

    default_categories = [
        # Expense categories
        {'name': 'Fuel & Vehicle Expense', 'type': 'expense', 'monthlyLimit': 3000, 'icon': '⛽', 'color': '#FF5722'},
        {'name': 'Shopping & Entertainment', 'type': 'expense', 'monthlyLimit': 10000, 'icon': '🛒', 'color': '#9C27B0'},
        {'name': 'Home Expense', 'type': 'expense', 'monthlyLimit': 7000, 'icon': '🏠', 'color': '#2196F3'},
        {'name': 'Food Outside', 'type': 'expense', 'monthlyLimit': 5000, 'icon': '🍔', 'color': '#FF9800'},
        {'name': 'To Mini', 'type': 'expense', 'monthlyLimit': 25000, 'icon': '💰', 'color': '#4CAF50'},
        {'name': 'Salary - Driver', 'type': 'expense', 'monthlyLimit': 0, 'icon': '🚗', 'color': '#795548'},
        {'name': 'Others', 'type': 'expense', 'monthlyLimit': 0, 'icon': '📦', 'color': '#607D8B'},
        {'name': 'Loan', 'type': 'expense', 'monthlyLimit': 45777, 'icon': '🏦', 'color': '#F44336'},

        # Farm category - handles both income and expenses
        {'name': 'Farm - Expense', 'type': 'expense', 'monthlyLimit': 30000, 'icon': '🌾', 'color': '#8BC34A'},
        {'name': 'Farm - Income', 'type': 'income', 'monthlyLimit': 0, 'icon': '🌾', 'color': '#4CAF50'},

        # Income categories
        {'name': 'Earned - Nidagundi', 'type': 'income', 'monthlyLimit': 0, 'icon': '💵', 'color': '#8BC34A'},
        {'name': 'Earned - Stocks', 'type': 'income', 'monthlyLimit': 0, 'icon': '📈', 'color': '#00BCD4'},
    ]

    for cat in default_categories:
        add_category(cat)

    # Initialize profile with carryover
    profile = {
        'PK': f'USER#{USER_ID}',
        'SK': 'PROFILE',
        'carryoverBalance': Decimal('-17000'),  # From your data
        'lastUpdated': datetime.now().isoformat()
    }
    table.put_item(Item=profile)

    return cors_response(200, {'message': 'Default data initialized'})

import os
from decimal import Decimal, InvalidOperation


def get_reward_per_day():
    value = os.environ.get('TODO_REWARD_PER_DAY', '300')
    try:
        reward = Decimal(value)
    except (InvalidOperation, TypeError):
        raise ValueError('TODO_REWARD_PER_DAY must be a valid number')
    if reward < 0:
        raise ValueError('TODO_REWARD_PER_DAY cannot be negative')
    return reward


TODO_REWARD_PER_DAY = get_reward_per_day()

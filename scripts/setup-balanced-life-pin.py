"""Provision the Balanced Life password as an SSM SecureString."""

import getpass
import os
import re
import boto3


def main():
    region = os.environ.get('AWS_REGION', 'ap-south-1')
    name = os.environ.get('BALANCED_LIFE_PIN_PARAMETER', '/expense-tracker/balanced-life-pin')
    first = getpass.getpass('Enter the six-digit Balanced Life password: ')
    second = getpass.getpass('Confirm password: ')
    if not re.fullmatch(r'\d{6}', first) or first != second:
        raise SystemExit('The passwords must match and contain exactly six digits.')
    boto3.client('ssm', region_name=region).put_parameter(
        Name=name, Description='Balanced Life unlock password', Type='SecureString',
        Value=first, Overwrite=True
    )
    print(f'SSM SecureString provisioned at {name} in {region}.')


if __name__ == '__main__':
    main()

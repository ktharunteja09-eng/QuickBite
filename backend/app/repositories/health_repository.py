"""Repository-layer DynamoDB readiness probe.

Uses a single-key GetItem (no Scan, no DescribeTable) so routes never import
or call Boto3/Botocore directly and the check passes under least-privilege IAM.
"""

from __future__ import annotations

from botocore.exceptions import BotoCoreError, ClientError

from app.extensions import get_users_table

_HEALTHCHECK_KEY = {"user_id": "__healthcheck__"}


def check_dynamodb_ready() -> tuple[bool, str | None]:
    """Perform a lightweight GetItem probe against the Users table.

    Returns:
        (True, None) on success, or (False, exception_class_name) on failure.
    """
    try:
        get_users_table().get_item(Key=_HEALTHCHECK_KEY, ConsistentRead=False)
        return True, None
    except (BotoCoreError, ClientError) as exc:
        return False, type(exc).__name__

from django.conf import settings
from django.db import transaction
from django.utils.timezone import now as timezone_now

from zerver.models import OAuthAppApproval, Realm, RealmAuditLog, UserProfile
from zerver.models.realm_audit_logs import AuditLogEventType

if settings.ENABLE_ZULIP_OAUTH:
    from zerver.lib.oauth2 import revoke_oauth_app_tokens


@transaction.atomic(durable=True)
def do_approve_oauth_app(
    realm: Realm, client_id: str, *, acting_user: UserProfile | None
) -> OAuthAppApproval:
    approval = OAuthAppApproval.objects.create(
        realm=realm, client_id=client_id, approved_by=acting_user
    )
    RealmAuditLog.objects.create(
        realm=realm,
        acting_user=acting_user,
        event_type=AuditLogEventType.OAUTH_APP_APPROVED,
        event_time=timezone_now(),
        extra_data={"client_id": client_id},
    )
    return approval


@transaction.atomic(durable=True)
def do_withdraw_oauth_app_approval(
    approval: OAuthAppApproval, *, acting_user: UserProfile | None
) -> None:
    realm = approval.realm
    client_id = approval.client_id
    approval.delete()
    # Members who connected the app are disconnected, and will have
    # to connect it again if the organization approves it again.
    revoke_oauth_app_tokens(realm, client_id)
    RealmAuditLog.objects.create(
        realm=realm,
        acting_user=acting_user,
        event_type=AuditLogEventType.OAUTH_APP_APPROVAL_WITHDRAWN,
        event_time=timezone_now(),
        extra_data={"client_id": client_id},
    )

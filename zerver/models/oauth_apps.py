from django.db import models
from django.utils.timezone import now as timezone_now

from zerver.models.realms import Realm
from zerver.models.users import UserProfile


class OAuthAppApproval(models.Model):
    """An OAuth app this organization lets its members connect."""

    realm = models.ForeignKey(Realm, on_delete=models.CASCADE)
    # This is intentionally a string rather than a foreign key to
    # oauth2_provider's Application, since oauth2_provider is only
    # installed with ENABLE_ZULIP_OAUTH, and a CIMD app can be
    # approved before its first use creates its row. The length
    # matches Application.client_id.
    client_id = models.CharField(max_length=255)
    approved_by = models.ForeignKey(UserProfile, null=True, on_delete=models.SET_NULL)
    date_approved = models.DateTimeField(default=timezone_now)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["realm", "client_id"], name="zerver_oauthappapproval_uniq"
            ),
        ]

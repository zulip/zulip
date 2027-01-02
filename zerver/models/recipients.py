import hashlib
from collections import defaultdict
from typing import TYPE_CHECKING

from django.db import models, transaction
from django.db.models import QuerySet
from typing_extensions import override

from zerver.lib.display_recipient import get_display_recipient

if TYPE_CHECKING:
    from zerver.models import Subscription


class Recipient(models.Model):
    """Represents an audience that can potentially receive messages in Zulip.

    This table essentially functions as a generic foreign key that
    allows Message.recipient_id to be a simple ForeignKey representing
    the audience for a message, while supporting the different types
    of audiences Zulip supports for a message.

    Recipient has just two attributes: The enum type, and a type_id,
    which is the ID of the Stream/DirectMessageGroup object containing
    all the metadata for the audience. There are 2 recipient types:

    1. Stream message: The type_id is the ID of the associated Stream.
    2. Direct message: The type_id is the ID of the associated
       DirectMessageGroup object, which encodes the set of users in
       the conversation. The set of users is usually retrieved via the
       Subscription table. See the DirectMessageGroup model for
       details.

    See also the Subscription model, which stores which UserProfile
    objects are subscribed to which Recipient objects.
    """

    id = models.AutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")
    type_id = models.IntegerField(db_index=True)
    type = models.PositiveSmallIntegerField(db_index=True)
    # Valid types are {stream, direct_message_group}

    # The type for stream messages.
    STREAM = 2
    # The type for direct messages (both 1:1 and group).
    DIRECT_MESSAGE_GROUP = 3

    class Meta:
        unique_together = ("type", "type_id")

    @override
    def __str__(self) -> str:
        return f"{self.label()} ({self.type_id}, {self.type})"

    def label(self) -> str:
        from zerver.models import Stream

        if self.type == Recipient.STREAM:
            return Stream.objects.get(id=self.type_id).name
        else:
            return str(get_display_recipient(self))


def get_direct_message_group_user_ids(recipient: Recipient) -> QuerySet["Subscription", int]:
    from zerver.models import Subscription

    assert recipient.type == Recipient.DIRECT_MESSAGE_GROUP

    return (
        Subscription.objects.filter(
            recipient=recipient,
        )
        .order_by("user_profile_id")
        .values_list("user_profile_id", flat=True)
    )


def bulk_get_direct_message_group_user_ids(recipient_ids: list[int]) -> dict[int, set[int]]:
    """
    Takes a list of direct_message_group type recipient_ids, returns
    a dictmapping recipient id to list of user ids in the direct
    message group.

    We rely on our caller to pass us recipient_ids that correspond
    to direct_message_group, but technically this function is valid
    for any typeof subscription.
    """
    from zerver.models import Subscription

    if not recipient_ids:
        return {}

    subscriptions = Subscription.objects.filter(
        recipient_id__in=recipient_ids,
    ).only("user_profile_id", "recipient_id")

    result_dict: dict[int, set[int]] = defaultdict(set)
    for subscription in subscriptions:
        result_dict[subscription.recipient_id].add(subscription.user_profile_id)

    return result_dict


class DirectMessageGroup(models.Model):
    """
    Represents a group of individuals who may have a
    group direct message conversation together.

    The membership of the DirectMessageGroup is stored in the Subscription
    table just like with Streams - for each user in the DirectMessageGroup,
    there is a Subscription object tied to the UserProfile and the
    DirectMessageGroup's recipient object.

    A hash of the list of user IDs is stored in the huddle_hash field
    below, to support efficiently mapping from a set of users to the
    corresponding DirectMessageGroup object.
    """

    # We omit db_index and unique, as that also results in a useless
    # varchar_pattern_ops index; see Meta, below.
    huddle_hash = models.CharField(max_length=40)
    # Foreign key to the Recipient object for this DirectMessageGroup.
    recipient = models.OneToOneField(Recipient, null=True, on_delete=models.SET_NULL)

    group_size = models.IntegerField()

    total_messages = models.IntegerField(default=0)
    first_message = models.OneToOneField(
        "zerver.Message",
        null=True,
        on_delete=models.SET_NULL,
        related_name="direct_message_group_first",
    )
    last_message = models.OneToOneField(
        "zerver.Message",
        null=True,
        on_delete=models.SET_NULL,
        related_name="direct_message_group_last",
    )

    # TODO: The model still uses the old "zerver_huddle" database table.
    # As a part of the migration of "Huddle" to "DirectMessageGroup"
    # it needs to be renamed to "zerver_directmessagegroup".
    class Meta:
        db_table = "zerver_huddle"
        constraints = [
            models.UniqueConstraint(fields=["huddle_hash"], name="zerver_huddle_huddle_hash_key")
        ]


def get_direct_message_group_hash(id_list: list[int]) -> str:
    id_list = sorted(set(id_list))
    hash_key = ",".join(str(x) for x in id_list)
    return hashlib.sha1(hash_key.encode()).hexdigest()


def set_up_new_direct_message_groups(
    direct_message_groups: list[tuple[DirectMessageGroup, list[int]]],
) -> None:
    """
    Takes newly created DirectMessageGroup objects, each with the
    list of its user IDs, and creates their Recipient objects and
    their users' subscriptions.
    """
    from zerver.models import Subscription, UserProfile

    groups = [direct_message_group for direct_message_group, _ in direct_message_groups]
    recipients = Recipient.objects.bulk_create(
        Recipient(type_id=direct_message_group.id, type=Recipient.DIRECT_MESSAGE_GROUP)
        for direct_message_group in groups
    )
    for direct_message_group, recipient in zip(groups, recipients, strict=True):
        direct_message_group.recipient = recipient
    DirectMessageGroup.objects.bulk_update(groups, ["recipient"])

    user_ids = {user_id for _, id_list in direct_message_groups for user_id in id_list}
    is_user_active = dict(
        UserProfile.objects.filter(id__in=user_ids).values_list("id", "is_active")
    )
    Subscription.objects.bulk_create(
        Subscription(
            recipient=direct_message_group.recipient,
            user_profile_id=user_id,
            is_user_active=is_user_active[user_id],
        )
        for direct_message_group, id_list in direct_message_groups
        for user_id in id_list
        if user_id in is_user_active
    )


def get_or_create_direct_message_group(id_list: list[int]) -> DirectMessageGroup:
    """
    Takes a list of user IDs and returns the DirectMessageGroup
    object for the group consisting of these users. If the
    DirectMessageGroup object does not yet exist, it will be
    transparently created.
    """
    direct_message_groups = bulk_get_or_create_direct_message_groups([id_list])
    return direct_message_groups[get_direct_message_group_hash(id_list)]


def bulk_get_or_create_direct_message_groups(
    id_lists: list[list[int]],
) -> dict[str, DirectMessageGroup]:
    """
    Takes lists of user IDs and returns, by their hash, the
    DirectMessageGroup objects for the groups consisting of these
    users, creating those that do not yet exist. The number of
    queries doesn't depend on the number of groups.
    """
    id_lists_by_hash: dict[str, list[int]] = {}
    for id_list in id_lists:
        assert len(id_list) == len(set(id_list))
        id_lists_by_hash[get_direct_message_group_hash(id_list)] = id_list

    with transaction.atomic(savepoint=False):
        direct_message_groups = {
            direct_message_group.huddle_hash: direct_message_group
            for direct_message_group in DirectMessageGroup.objects.filter(
                huddle_hash__in=id_lists_by_hash.keys()
            )
        }
        new_id_lists_by_hash = {
            direct_message_group_hash: id_list
            for direct_message_group_hash, id_list in id_lists_by_hash.items()
            if direct_message_group_hash not in direct_message_groups
        }
        if len(new_id_lists_by_hash) == 0:
            return direct_message_groups

        DirectMessageGroup.objects.bulk_create(
            [
                DirectMessageGroup(huddle_hash=direct_message_group_hash, group_size=len(id_list))
                # Inserting in a consistent order keeps concurrent
                # requests creating the same groups from deadlocking.
                for direct_message_group_hash, id_list in sorted(new_id_lists_by_hash.items())
            ],
            # Another request may have created some of these groups
            # since our query above.
            ignore_conflicts=True,
        )
        # With ignore_conflicts, the database doesn't return the IDs of
        # the new rows, so we fetch them.
        new_direct_message_groups = list(
            DirectMessageGroup.objects.filter(huddle_hash__in=new_id_lists_by_hash.keys())
        )
        set_up_new_direct_message_groups(
            [
                (direct_message_group, new_id_lists_by_hash[direct_message_group.huddle_hash])
                for direct_message_group in new_direct_message_groups
                # Groups that another request created already have
                # their recipient, since it was set in that request's
                # transaction.
                if direct_message_group.recipient_id is None
            ]
        )
        for direct_message_group in new_direct_message_groups:
            direct_message_groups[direct_message_group.huddle_hash] = direct_message_group
        return direct_message_groups


def get_direct_message_group(id_list: list[int]) -> DirectMessageGroup | None:
    """
    Takes a list of user IDs and returns the DirectMessageGroup
    object for the group consisting of these users if exists. If
    the DirectMessageGroup object does not yet exist, it will
    return None.
    """
    assert len(id_list) == len(set(id_list))
    try:
        direct_message_group_hash = get_direct_message_group_hash(id_list)
        return DirectMessageGroup.objects.get(
            huddle_hash=direct_message_group_hash,
            group_size=len(id_list),
        )
    except DirectMessageGroup.DoesNotExist:
        return None

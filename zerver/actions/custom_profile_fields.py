from collections.abc import Iterable
from datetime import datetime

import orjson
from django.db import transaction
from django.utils.timezone import now as timezone_now
from django.utils.translation import gettext as _

from zerver.actions.message_send import send_user_profile_update_notification
from zerver.lib.event_types import CustomProfileField as CustomProfileFieldData
from zerver.lib.event_types import (
    CustomProfileFieldsEvent,
    DetailedCustomProfile,
    PersonCustomProfileField,
    RealmUserUpdateEvent,
)
from zerver.lib.exceptions import JsonableError
from zerver.lib.external_accounts import DEFAULT_EXTERNAL_ACCOUNTS
from zerver.lib.mention import silent_mention_syntax_for_user
from zerver.lib.streams import render_stream_description
from zerver.lib.types import (
    ProfileDataElementBase,
    ProfileDataElementUpdateDict,
    ProfileFieldData,
    UserProfileChangeDict,
)
from zerver.lib.users import get_user_ids_who_can_access_user
from zerver.models import (
    CustomProfileField,
    CustomProfileFieldValue,
    Realm,
    RealmAuditLog,
    UserProfile,
)
from zerver.models.custom_profile_fields import custom_profile_fields_for_realm
from zerver.models.realm_audit_logs import AuditLogEventType
from zerver.models.users import active_user_ids
from zerver.tornado.django_api import send_event_on_commit


def notify_realm_custom_profile_fields(realm: Realm) -> None:
    fields = custom_profile_fields_for_realm(realm.id)
    event = CustomProfileFieldsEvent(
        fields=[DetailedCustomProfile(**f.as_dict()) for f in fields],
    )
    send_event_on_commit(realm, event, active_user_ids(realm.id))


@transaction.atomic(durable=True)
def try_add_realm_default_custom_profile_field(
    realm: Realm,
    field_subtype: str,
    display_in_profile_summary: bool = False,
    required: bool = False,
    editable_by_user: bool = True,
    use_for_user_matching: bool = False,
    *,
    acting_user: UserProfile | None,
) -> CustomProfileField:
    field_data = DEFAULT_EXTERNAL_ACCOUNTS[field_subtype]
    custom_profile_field = CustomProfileField(
        realm=realm,
        name=str(field_data.name),
        field_type=CustomProfileField.EXTERNAL_ACCOUNT,
        hint=field_data.hint,
        field_data=orjson.dumps(dict(subtype=field_subtype)).decode(),
        display_in_profile_summary=display_in_profile_summary,
        required=required,
        editable_by_user=editable_by_user,
        use_for_user_matching=use_for_user_matching,
    )
    custom_profile_field.save()
    custom_profile_field.order = custom_profile_field.id
    custom_profile_field.save(update_fields=["order"])

    RealmAuditLog.objects.create(
        realm=realm,
        acting_user=acting_user,
        event_type=AuditLogEventType.REALM_CUSTOM_PROFILE_FIELD_CREATED,
        event_time=timezone_now(),
        extra_data={
            "custom_profile_field": custom_profile_field_to_dict(custom_profile_field),
        },
    )

    notify_realm_custom_profile_fields(realm)
    return custom_profile_field


def custom_profile_field_to_dict(field: CustomProfileField) -> ProfileDataElementBase:
    field_dict = field.as_dict()
    field_dict["display_in_profile_summary"] = field.display_in_profile_summary
    field_dict["use_for_user_matching"] = field.use_for_user_matching
    return field_dict


@transaction.atomic(durable=True)
def try_add_realm_custom_profile_field(
    realm: Realm,
    name: str,
    field_type: int,
    hint: str = "",
    field_data: ProfileFieldData | None = None,
    display_in_profile_summary: bool = False,
    required: bool = False,
    editable_by_user: bool = True,
    use_for_user_matching: bool = False,
    *,
    acting_user: UserProfile | None,
) -> CustomProfileField:
    custom_profile_field = CustomProfileField(
        realm=realm,
        name=name,
        field_type=field_type,
        display_in_profile_summary=display_in_profile_summary,
        required=required,
        editable_by_user=editable_by_user,
        use_for_user_matching=use_for_user_matching,
    )
    custom_profile_field.hint = hint
    if custom_profile_field.field_type in (
        CustomProfileField.DROPDOWN,
        CustomProfileField.EXTERNAL_ACCOUNT,
    ):
        custom_profile_field.field_data = orjson.dumps(field_data or {}).decode()

    custom_profile_field.save()
    custom_profile_field.order = custom_profile_field.id
    custom_profile_field.save(update_fields=["order"])

    RealmAuditLog.objects.create(
        realm=realm,
        acting_user=acting_user,
        event_type=AuditLogEventType.REALM_CUSTOM_PROFILE_FIELD_CREATED,
        event_time=timezone_now(),
        extra_data={
            "custom_profile_field": custom_profile_field_to_dict(custom_profile_field),
        },
    )

    notify_realm_custom_profile_fields(realm)
    return custom_profile_field


@transaction.atomic(durable=True)
def do_remove_realm_custom_profile_field(
    realm: Realm,
    field: CustomProfileField,
    *,
    acting_user: UserProfile | None,
) -> None:
    """
    Deleting a field will also delete the user profile data
    associated with it in CustomProfileFieldValue model.
    """
    field_dict = custom_profile_field_to_dict(field)
    field.delete()

    RealmAuditLog.objects.create(
        realm=realm,
        acting_user=acting_user,
        event_type=AuditLogEventType.REALM_CUSTOM_PROFILE_FIELD_DELETED,
        event_time=timezone_now(),
        extra_data={
            "custom_profile_field": field_dict,
        },
    )

    notify_realm_custom_profile_fields(realm)


def do_remove_realm_custom_profile_fields(realm: Realm) -> None:
    CustomProfileField.objects.filter(realm=realm).delete()


def remove_custom_profile_field_value_if_required(
    field: CustomProfileField,
    field_data: ProfileFieldData,
    acting_user: UserProfile | None,
    *,
    event_time: datetime,
) -> None:
    old_values = set(orjson.loads(field.field_data).keys())
    new_values = set(field_data.keys())
    removed_values = old_values - new_values

    if not removed_values:
        return

    values_to_delete = CustomProfileFieldValue.objects.filter(
        field=field, value__in=removed_values
    ).select_related("user_profile__realm")

    updated_users = [field_value.user_profile for field_value in values_to_delete]

    audit_logs = [
        RealmAuditLog(
            realm=field_value.user_profile.realm,
            acting_user=acting_user,
            modified_user=field_value.user_profile,
            event_type=AuditLogEventType.USER_CUSTOM_PROFILE_FIELD_VALUE_CHANGED,
            event_time=event_time,
            extra_data={
                "field_id": field.id,
                RealmAuditLog.OLD_VALUE: field_value.value,
                RealmAuditLog.NEW_VALUE: None,
            },
        )
        for field_value in values_to_delete
    ]
    RealmAuditLog.objects.bulk_create(audit_logs)

    values_to_delete.delete()

    for user_profile in updated_users:
        notify_user_update_custom_profile_data(
            user_profile, field_id=field.id, value=None, rendered_value=None
        )


@transaction.atomic(durable=True)
def try_update_realm_custom_profile_field(
    realm: Realm,
    field: CustomProfileField,
    name: str | None = None,
    hint: str | None = None,
    field_data: ProfileFieldData | None = None,
    display_in_profile_summary: bool | None = None,
    required: bool | None = None,
    editable_by_user: bool | None = None,
    use_for_user_matching: bool | None = None,
    *,
    acting_user: UserProfile | None,
) -> None:
    now = timezone_now()
    update_fields = []
    if name is not None:
        field.name = name
        update_fields.append("name")
    if hint is not None:
        field.hint = hint
        update_fields.append("hint")
    if required is not None:
        field.required = required
        update_fields.append("required")
    if editable_by_user is not None:
        field.editable_by_user = editable_by_user
        update_fields.append("editable_by_user")
    if display_in_profile_summary is not None:
        field.display_in_profile_summary = display_in_profile_summary
        update_fields.append("display_in_profile_summary")
    if use_for_user_matching is not None:
        field.use_for_user_matching = use_for_user_matching
        update_fields.append("use_for_user_matching")

    if field.field_type in (
        CustomProfileField.DROPDOWN,
        CustomProfileField.EXTERNAL_ACCOUNT,
    ):
        # If field_data is None, field_data is unchanged and there is no need for
        # comparing field_data values.
        if field_data is not None and field.field_type == CustomProfileField.DROPDOWN:
            remove_custom_profile_field_value_if_required(
                field, field_data, acting_user, event_time=now
            )

        # If field.field_data is the default empty string, we will set field_data
        # to an empty dict.
        if field_data is not None or field.field_data == "":
            field.field_data = orjson.dumps(field_data or {}).decode()
            update_fields.append("field_data")

    field.save(update_fields=update_fields)

    RealmAuditLog.objects.create(
        realm=realm,
        acting_user=acting_user,
        event_type=AuditLogEventType.REALM_CUSTOM_PROFILE_FIELD_UPDATED,
        event_time=now,
        extra_data={
            "field_id": field.id,
            "changed_field": custom_profile_field_to_dict(field),
        },
    )

    notify_realm_custom_profile_fields(realm)


@transaction.atomic(durable=True)
def try_reorder_realm_custom_profile_fields(
    realm: Realm, order: Iterable[int], *, acting_user: UserProfile | None
) -> None:
    order_mapping = {_[1]: _[0] for _ in enumerate(order)}
    custom_profile_fields = list(CustomProfileField.objects.filter(realm=realm).order_by("order"))
    old_order = [field.id for field in custom_profile_fields]

    for custom_profile_field in custom_profile_fields:
        if custom_profile_field.id not in order_mapping:
            raise JsonableError(_("Invalid order mapping."))
    for custom_profile_field in custom_profile_fields:
        custom_profile_field.order = order_mapping[custom_profile_field.id]
        custom_profile_field.save(update_fields=["order"])

    RealmAuditLog.objects.create(
        realm=realm,
        acting_user=acting_user,
        event_type=AuditLogEventType.REALM_CUSTOM_PROFILE_FIELD_ORDER_CHANGED,
        event_time=timezone_now(),
        extra_data={
            RealmAuditLog.OLD_VALUE: old_order,
            RealmAuditLog.NEW_VALUE: list(order),
        },
    )

    notify_realm_custom_profile_fields(realm)


def notify_user_update_custom_profile_data(
    user_profile: UserProfile,
    *,
    field_id: int,
    value: str | None,
    rendered_value: str | None,
) -> None:
    custom_profile_field = CustomProfileFieldData(id=field_id, value=value)
    if rendered_value:
        custom_profile_field.rendered_value = rendered_value
    event = RealmUserUpdateEvent(
        person=PersonCustomProfileField(
            user_id=user_profile.id, custom_profile_field=custom_profile_field
        ),
    )
    send_event_on_commit(user_profile.realm, event, get_user_ids_who_can_access_user(user_profile))


@transaction.atomic(savepoint=False)
def do_update_user_custom_profile_data_if_changed(
    user_profile: UserProfile,
    data: list[ProfileDataElementUpdateDict],
    acting_user: UserProfile | None,
    notify: bool,
) -> None:
    changes: list[UserProfileChangeDict] = []

    field_ids = [custom_profile_field["id"] for custom_profile_field in data]

    existing_field_values_by_field_id = {
        field_value.field_id: field_value
        for field_value in CustomProfileFieldValue.objects.filter(
            user_profile=user_profile, field_id__in=field_ids
        ).select_related("field")
    }

    field_values_to_create = [
        CustomProfileFieldValue(user_profile=user_profile, field=field)
        for field in CustomProfileField.objects.filter(
            realm_id=user_profile.realm_id,
            id__in=[
                field_id
                for field_id in field_ids
                if field_id not in existing_field_values_by_field_id
            ],
        )
    ]
    field_ids_to_create = {field_value.field_id for field_value in field_values_to_create}

    if field_values_to_create:
        # Two requests can both see no existing value for a field and
        # both attempt to create one; ignore_conflicts lets whichever
        # request's INSERT lands second be silently skipped instead of
        # raising IntegrityError on the unique_together(user_profile,
        # field) constraint. Django doesn't populate the inserted
        # objects in this mode, so we re-fetch to get the current,
        # authoritative rows -- which may belong to the other request.
        CustomProfileFieldValue.objects.bulk_create(field_values_to_create, ignore_conflicts=True)
        refetched_field_values_by_field_id = {
            field_value.field_id: field_value
            for field_value in CustomProfileFieldValue.objects.filter(
                user_profile=user_profile, field_id__in=field_ids_to_create
            ).select_related("field")
        }
    else:
        refetched_field_values_by_field_id = {}

    field_values_by_field_id: dict[int, CustomProfileFieldValue] = {
        **existing_field_values_by_field_id,
        **refetched_field_values_by_field_id,
    }

    modified_field_values: list[CustomProfileFieldValue] = []
    audit_logs: list[RealmAuditLog] = []
    now = timezone_now()

    for custom_profile_field in data:
        field_id = custom_profile_field["id"]
        field_value = field_values_by_field_id[field_id]
        old_raw_value = None if field_id in field_ids_to_create else field_value.value

        # field_value.value is a TextField() so we need to have field["value"]
        # in string form to correctly make comparisons and assignments.
        if isinstance(custom_profile_field["value"], str):
            custom_profile_field_value_string = custom_profile_field["value"]
        else:
            custom_profile_field_value_string = orjson.dumps(custom_profile_field["value"]).decode()

        if (
            field_id not in field_ids_to_create
            and field_value.value == custom_profile_field_value_string
        ):
            # If the field value isn't actually being changed to a different one,
            # we have nothing to do here for this field.
            continue

        old_value = get_custom_profile_field_display_value(field_value)

        field_value.value = custom_profile_field_value_string
        if field_value.field.is_renderable():
            field_value.rendered_value = render_stream_description(
                custom_profile_field_value_string, user_profile.realm
            )
        modified_field_values.append(field_value)

        audit_logs.append(
            RealmAuditLog(
                realm=user_profile.realm,
                acting_user=acting_user,
                modified_user=user_profile,
                event_type=AuditLogEventType.USER_CUSTOM_PROFILE_FIELD_VALUE_CHANGED,
                event_time=now,
                extra_data={
                    "field_id": field_value.field_id,
                    RealmAuditLog.OLD_VALUE: old_raw_value,
                    RealmAuditLog.NEW_VALUE: field_value.value,
                },
            )
        )

        notify_user_update_custom_profile_data(
            user_profile,
            field_id=field_value.field_id,
            value=field_value.value,
            rendered_value=field_value.rendered_value,
        )

        new_value = get_custom_profile_field_display_value(field_value)

        changes.append(
            UserProfileChangeDict(
                field_name=field_value.field.name,
                old_value=old_value,
                new_value=new_value,
            )
        )

    CustomProfileFieldValue.objects.bulk_update(modified_field_values, ["value", "rendered_value"])
    RealmAuditLog.objects.bulk_create(audit_logs)

    if changes and notify:
        send_user_profile_update_notification(
            user_profile=user_profile, acting_user=acting_user, changes=changes
        )


def get_custom_profile_field_display_value(field_value: CustomProfileFieldValue) -> str:
    """Convert custom profile field value to human-readable string based on field type."""
    if not field_value.value:
        return ""
    type = field_value.field.field_type

    if type == CustomProfileField.DROPDOWN:
        field_data_dict = orjson.loads(field_value.field.field_data)
        value_key = field_value.value
        return field_data_dict[value_key]["text"]

    if type == CustomProfileField.USER:
        user_ids = orjson.loads(field_value.value)
        users = UserProfile.objects.filter(id__in=user_ids).only("id", "full_name")
        users_mentions = [silent_mention_syntax_for_user(user) for user in users]
        return (", ").join(users_mentions)

    return field_value.value


@transaction.atomic(savepoint=False)
def check_remove_custom_profile_field_value(
    user_profile: UserProfile, field_id: int, acting_user: UserProfile, notify: bool
) -> None:
    try:
        custom_profile_field = CustomProfileField.objects.get(realm=user_profile.realm, id=field_id)
        if not acting_user.is_realm_admin and not custom_profile_field.editable_by_user:
            raise JsonableError(
                _(
                    "You are not allowed to change this field. Contact an administrator to update it."
                )
            )

        field_value = CustomProfileFieldValue.objects.get(
            field=custom_profile_field, user_profile=user_profile
        )
        old_raw_value = field_value.value
        old_value = get_custom_profile_field_display_value(field_value)
        field_value.delete()

        RealmAuditLog.objects.create(
            realm=user_profile.realm,
            acting_user=acting_user,
            modified_user=user_profile,
            event_type=AuditLogEventType.USER_CUSTOM_PROFILE_FIELD_VALUE_CHANGED,
            event_time=timezone_now(),
            extra_data={
                "field_id": field_id,
                RealmAuditLog.OLD_VALUE: old_raw_value,
                RealmAuditLog.NEW_VALUE: None,
            },
        )

        notify_user_update_custom_profile_data(
            user_profile, field_id=field_id, value=None, rendered_value=None
        )
        if notify:
            changes: list[UserProfileChangeDict] = [
                UserProfileChangeDict(
                    field_name=custom_profile_field.name,
                    old_value=old_value,
                    new_value="",
                )
            ]
            send_user_profile_update_notification(
                user_profile=user_profile, acting_user=acting_user, changes=changes
            )
    except CustomProfileField.DoesNotExist:
        raise JsonableError(_("Field id {id} not found.").format(id=field_id))
    except CustomProfileFieldValue.DoesNotExist:
        pass

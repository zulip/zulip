from django.core.exceptions import ValidationError
from django.db import transaction
from django.utils.timezone import now as timezone_now
from pygments.lexers import get_all_lexers

from zerver.actions.realm_settings import do_set_realm_property
from zerver.actions.streams import bulk_change_default_code_block_language
from zerver.lib.event_types import RealmPlayground as RealmPlaygroundData
from zerver.lib.event_types import RealmPlaygroundsEvent
from zerver.lib.exceptions import ValidationFailureError
from zerver.lib.types import RealmPlaygroundDict
from zerver.models import Realm, RealmAuditLog, RealmPlayground, UserProfile
from zerver.models.realm_audit_logs import AuditLogEventType
from zerver.models.realm_playgrounds import get_realm_playgrounds
from zerver.models.streams import get_all_streams
from zerver.models.users import active_user_ids
from zerver.tornado.django_api import send_event_on_commit


def notify_realm_playgrounds(realm: Realm, realm_playgrounds: list[RealmPlaygroundDict]) -> None:
    event = RealmPlaygroundsEvent(
        realm_playgrounds=[RealmPlaygroundData(**p) for p in realm_playgrounds],
    )
    send_event_on_commit(realm, event, active_user_ids(realm.id))


@transaction.atomic(durable=True)
def check_add_realm_playground(
    realm: Realm,
    *,
    acting_user: UserProfile | None,
    name: str,
    pygments_language: str,
    url_template: str,
) -> int:
    realm_playground = RealmPlayground(
        realm=realm,
        name=name,
        pygments_language=pygments_language,
        url_template=url_template,
    )
    # The additional validations using url_template_validation
    # check_pygments_language, etc are included in full_clean.
    # Because we want to avoid raising ValidationError from this check_*
    # function, we do error handling here to turn it into a JsonableError.
    try:
        realm_playground.full_clean()
    except ValidationError as e:
        raise ValidationFailureError(e)
    realm_playground.save()
    realm_playgrounds = get_realm_playgrounds(realm)
    RealmAuditLog.objects.create(
        realm=realm,
        acting_user=acting_user,
        event_type=AuditLogEventType.REALM_PLAYGROUND_ADDED,
        event_time=timezone_now(),
        extra_data={
            "realm_playgrounds": realm_playgrounds,
            "added_playground": RealmPlaygroundDict(
                id=realm_playground.id,
                name=realm_playground.name,
                pygments_language=realm_playground.pygments_language,
                url_template=realm_playground.url_template,
            ),
        },
    )
    notify_realm_playgrounds(realm, realm_playgrounds)
    return realm_playground.id


def get_pygments_alias(language: str) -> str:
    """Returns the Pygments alias for a language, given either an alias
    or the language's name, ignoring case. Returns "" for languages
    that Pygments doesn't know about.
    """
    lowercase_language = language.lower()
    for name, aliases, _, _ in get_all_lexers():
        if lowercase_language in aliases:
            return lowercase_language
        if aliases and lowercase_language == name.lower():
            return aliases[0]
    return ""


@transaction.atomic(durable=True)
def do_remove_realm_playground(
    realm: Realm, realm_playground: RealmPlayground, *, acting_user: UserProfile | None
) -> None:
    # Serialize deletions so concurrent requests agree on the last playground for a language.
    realm.refresh_from_db(from_queryset=Realm.objects.select_for_update(no_key=True))
    language = realm_playground.pygments_language
    removed_playground = {
        "name": realm_playground.name,
        "pygments_language": language,
        "url_template": realm_playground.url_template,
    }

    realm_playground.delete()
    realm_playgrounds = get_realm_playgrounds(realm)

    # Match the exact language IDs offered by combined_code_language_options,
    # which include all Pygments aliases.
    new_language = get_pygments_alias(language)
    if new_language != language and not any(
        playground["pygments_language"] == language for playground in realm_playgrounds
    ):
        if realm.default_code_block_language == language:
            do_set_realm_property(
                realm, "default_code_block_language", new_language, acting_user=acting_user
            )
        streams = list(
            get_all_streams(realm)
            .filter(default_code_block_language=language)
            .order_by("id")
            .select_for_update(no_key=True)
        )
        bulk_change_default_code_block_language(
            realm, streams, new_language, acting_user=acting_user
        )

    RealmAuditLog.objects.create(
        realm=realm,
        acting_user=acting_user,
        event_type=AuditLogEventType.REALM_PLAYGROUND_REMOVED,
        event_time=timezone_now(),
        extra_data={
            "realm_playgrounds": realm_playgrounds,
            "removed_playground": removed_playground,
        },
    )

    notify_realm_playgrounds(realm, realm_playgrounds)

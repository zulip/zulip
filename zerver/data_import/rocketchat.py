import logging
import os
import struct
import uuid
from collections import defaultdict
from collections.abc import Callable, Iterator
from email.headerregistry import Address
from typing import IO, Any

import bson
from bson.errors import InvalidBSON
from bsonstream import KeyValueBSONInput
from django.conf import settings
from django.forms.models import model_to_dict

from zerver.data_import.import_util import (
    AttachmentRecordData,
    SubscriberHandler,
    UploadRecordData,
    ZerverFieldsT,
    build_attachment,
    build_direct_message_group,
    build_direct_message_group_subscriptions,
    build_message,
    build_realm,
    build_realm_emoji,
    build_recipients,
    build_stream,
    build_stream_subscriptions,
    build_user_profile,
    build_zerver_realm,
    create_converted_data_files,
    get_attachment_path_and_content,
    make_subscriber_map,
    make_user_messages,
)
from zerver.data_import.sequencer import NEXT_ID, IdMapper
from zerver.data_import.user_handler import UserHandler
from zerver.lib.emoji import name_to_codepoint
from zerver.lib.export import batched, do_common_export_processes
from zerver.lib.markdown import IMAGE_EXTENSIONS
from zerver.lib.upload import sanitize_name
from zerver.models import Reaction, RealmEmoji, Recipient, UserProfile
from zerver.models.realms import get_fake_email_domain

bson_codec_options = bson.DEFAULT_CODEC_OPTIONS.with_options(tz_aware=True)

MESSAGE_BATCH_SIZE = 1000

# We parse GridFS chunk document headers directly rather than using
# bson.decode or KeyValueBSONInput, because chunk documents contain
# large binary data payloads (up to 16 MB each).  Using bson.decode
# would require reading the entire document into memory; using
# KeyValueBSONInput with fast_string_prematch still reads every byte
# (it just skips the BSON decode).  By parsing only the small header
# portion, the index pass reads ~200 bytes per chunk regardless of
# payload size.
#
# GridFS chunk documents have the schema {_id: ObjectId, files_id,
# n: int32, data: BinData}.  Per the GridFS spec, _id, files_id, and
# n appear before the large data field and together occupy ~60 bytes
# for typical Rocket.Chat document IDs.  We read 200 bytes to allow
# for IDs up to ~140 characters; if the fields aren't found within
# that window, the import aborts with a clear error rather than
# silently producing corrupt output.
_CHUNK_HEADER_READ_SIZE = 200


def _parse_chunk_header(raw: bytes) -> tuple[str, int]:
    """Extract files_id and n from the beginning of a raw BSON chunk
    document header, without reading the large binary data payload.

    Walks BSON fields sequentially, handling only the types expected in
    GridFS chunk headers: ObjectId (0x07), UTF-8 string (0x02), and
    int32 (0x10).  Raises InvalidBSON on any unexpected structure —
    this is a data import from an untrusted source, so we reject
    anything outside the expected GridFS schema rather than trying to
    handle it.
    """
    pos = 4  # skip document size prefix
    files_id = None
    n_val = None

    while pos < len(raw) - 1:
        type_byte = raw[pos]
        if type_byte == 0x00:  # nocoverage  # end of document
            break
        pos += 1
        null_pos = raw.find(0, pos)
        if null_pos == -1 or null_pos - pos > 100:  # nocoverage
            raise InvalidBSON(f"Invalid or overlong field name at offset {pos}")
        key = raw[pos:null_pos].decode("ascii")
        pos = null_pos + 1

        if type_byte == 0x07:  # ObjectId — fixed 12 bytes
            if pos + 12 > len(raw):  # nocoverage
                break
            pos += 12
        elif type_byte == 0x02:  # UTF-8 string
            if pos + 4 > len(raw):  # nocoverage
                break
            (str_len,) = struct.unpack("<i", raw[pos : pos + 4])
            if str_len < 1 or pos + 4 + str_len > len(raw):  # nocoverage
                break
            if key == "files_id":
                files_id = raw[pos + 4 : pos + 4 + str_len - 1].decode("ascii")
            pos += 4 + str_len
        elif type_byte == 0x10:  # int32
            if pos + 4 > len(raw):  # nocoverage
                break
            if key == "n":
                (n_val,) = struct.unpack("<i", raw[pos : pos + 4])
            pos += 4
        else:  # nocoverage
            # Binary data or unrecognized type — stop scanning.
            break

        if files_id is not None and n_val is not None:
            break

    if files_id is None or n_val is None:  # nocoverage
        raise InvalidBSON(
            "Could not extract files_id and n from chunk header; "
            f"parsed {pos} of {len(raw)} header bytes"
        )

    return files_id, n_val


def _build_chunk_index(chunks_fh: IO[bytes]) -> dict[str, list[tuple[int, int]]]:
    """Build an index from files_id to sorted [(n, file_offset)] by scanning
    chunk document headers without reading the large binary data payloads.

    Each BSON document starts with a 4-byte little-endian size.  We read
    only the first few hundred bytes of each document to extract files_id
    and n, then seek past the remainder.
    """
    chunk_index: dict[str, list[tuple[int, int]]] = {}

    while True:
        doc_offset = chunks_fh.tell()
        size_bits = chunks_fh.read(4)
        if len(size_bits) < 4:
            break
        (doc_size,) = struct.unpack("<i", size_bits)
        if doc_size < 5:  # nocoverage — minimum BSON document is 5 bytes
            raise InvalidBSON(f"Invalid BSON document size {doc_size} at offset {doc_offset}")
        header_bytes = min(doc_size, _CHUNK_HEADER_READ_SIZE)
        header = size_bits + chunks_fh.read(header_bytes - 4)
        chunks_fh.seek(doc_offset + doc_size)

        files_id, n = _parse_chunk_header(header)
        chunk_index.setdefault(files_id, []).append((n, doc_offset))

    for entries in chunk_index.values():
        entries.sort()

    return chunk_index


def make_realm(
    realm_id: int, realm_subdomain: str, domain_name: str, rc_instance: dict[str, Any]
) -> ZerverFieldsT:
    created_at = float(rc_instance["_createdAt"].timestamp())

    zerver_realm = build_zerver_realm(realm_id, realm_subdomain, created_at, "Rocket.Chat")
    realm = build_realm(zerver_realm, realm_id, domain_name, import_source="rocketchat")

    # We may override these later.
    realm["zerver_defaultstream"] = []

    return realm


def process_users(
    user_id_to_user_map: dict[str, dict[str, Any]],
    realm_id: int,
    domain_name: str,
    user_handler: UserHandler,
    user_id_mapper: IdMapper[str],
) -> None:
    realm_owners: list[int] = []
    bots: list[int] = []

    for rc_user_id, user_dict in user_id_to_user_map.items():
        is_mirror_dummy = False
        is_bot = False
        is_active = True

        # Rocket.Chat has three user types:
        # "user": This is a regular user of the system.
        # "bot": A special user types for bots.
        # "unknown": This usually represents a livechat guest.
        if user_dict["type"] != "user":
            is_active = False

            if user_dict["type"] == "bot":
                is_bot = True
            else:
                is_mirror_dummy = True

        if user_dict.get("emails") is None:
            user_dict["emails"] = [
                {
                    "address": "{}-{}@{}".format(
                        user_dict["username"], user_dict["type"], domain_name
                    )
                }
            ]

        # TODO: Change this to use actual exported avatar
        avatar_source = UserProfile.DEFAULT_AVATAR_SOURCE
        full_name = user_dict["name"]
        id = user_id_mapper.get(rc_user_id)
        delivery_email = user_dict["emails"][0]["address"]
        email = user_dict["emails"][0]["address"]
        short_name = user_dict["username"]
        date_joined = float(user_dict["createdAt"].timestamp())
        timezone = "UTC"

        role = UserProfile.ROLE_MEMBER
        if "admin" in user_dict["roles"]:
            role = UserProfile.ROLE_REALM_OWNER
        elif "guest" in user_dict["roles"]:
            role = UserProfile.ROLE_GUEST
        if "bot" in user_dict["roles"]:
            is_bot = True

        if is_bot:
            bots.append(id)
        elif role == UserProfile.ROLE_REALM_OWNER:
            realm_owners.append(id)

        user = build_user_profile(
            avatar_source=avatar_source,
            date_joined=date_joined,
            delivery_email=delivery_email,
            email=email,
            full_name=full_name,
            id=id,
            is_active=is_active,
            role=role,
            is_mirror_dummy=is_mirror_dummy,
            realm_id=realm_id,
            short_name=short_name,
            timezone=timezone,
            is_bot=is_bot,
            bot_type=1 if is_bot else None,
        )
        user_handler.add_user(user)

    user_handler.validate_user_emails()
    # Set the first realm_owner as the owner of
    # all the bots.
    if realm_owners:
        for bot_id in bots:
            bot_user = user_handler.get_user(user_id=bot_id)
            bot_user["bot_owner"] = realm_owners[0]


def create_deleted_user(
    rc_user_id: str,
    date_joined: float,
    realm_id: int,
    domain_name: str,
    user_handler: UserHandler,
    user_id_mapper: IdMapper[str],
) -> int:
    user_id = user_id_mapper.get(rc_user_id)
    email = Address(
        username=f"deleteduser{user_id}",
        domain=get_fake_email_domain(domain_name),
    ).addr_spec
    user = build_user_profile(
        avatar_source=UserProfile.DEFAULT_AVATAR_SOURCE,
        date_joined=date_joined,
        delivery_email=email,
        email=email,
        full_name="Deleted user",
        id=user_id,
        is_active=False,
        role=UserProfile.ROLE_MEMBER,
        is_mirror_dummy=True,
        realm_id=realm_id,
        short_name=f"deleteduser{user_id}",
        timezone=UserProfile._meta.get_field("timezone").get_default(),
        is_deleted=True,
        is_imported_stub=False,
    )
    user_handler.add_user(user)
    return user_id


def truncate_name(name: str, name_id: int, max_length: int = 60) -> str:
    if len(name) > max_length:
        name_id_suffix = f" [{name_id}]"
        name = name[0 : max_length - len(name_id_suffix)] + name_id_suffix
    return name


def get_stream_name(rc_channel: dict[str, Any]) -> str:
    if rc_channel.get("teamMain"):
        stream_name = f"[TEAM] {rc_channel['name']}"
    else:
        stream_name = rc_channel["name"]

    stream_name = truncate_name(stream_name, rc_channel["_id"])

    return stream_name


ROCKETCHAT_DEFAULT_ANNOUNCEMENTS_CHANNEL_NAME = "general"


def convert_channel_data(
    realm: ZerverFieldsT,
    room_id_to_room_map: dict[str, dict[str, Any]],
    team_id_to_team_map: dict[str, dict[str, Any]],
    stream_id_mapper: IdMapper[str],
    realm_id: int,
) -> list[ZerverFieldsT]:
    zerver_realm = realm["zerver_realm"]

    streams = []

    for rc_room_id, channel_dict in room_id_to_room_map.items():
        date_created = float(channel_dict["ts"].timestamp())
        stream_id = stream_id_mapper.get(rc_room_id)
        invite_only = channel_dict["t"] == "p"

        stream_name = get_stream_name(channel_dict)

        stream_desc = channel_dict.get("description", "")
        if channel_dict.get("teamId") and not channel_dict.get("teamMain"):
            stream_desc = "[Team {} channel]. {}".format(
                team_id_to_team_map[channel_dict["teamId"]]["name"], stream_desc
            )

        # If the channel is read-only, then only admins and moderators
        # should be allowed to post in the converted Zulip stream.
        # For more details: https://zulip.com/help/channel-posting-policy
        #
        # See `Stream` model in `zerver/models/streams.py` to know about what each
        # number represent.
        stream_post_policy = 4 if channel_dict.get("ro", False) else 1

        stream = build_stream(
            date_created=date_created,
            realm_id=realm_id,
            name=stream_name,
            description=stream_desc,
            stream_id=stream_id,
            deactivated=channel_dict.get("archived", False),
            invite_only=invite_only,
            stream_post_policy=stream_post_policy,
        )

        if (
            stream_name == ROCKETCHAT_DEFAULT_ANNOUNCEMENTS_CHANNEL_NAME
            and not stream["deactivated"]
        ):
            zerver_realm[0]["new_stream_announcements_stream"] = stream["id"]
            zerver_realm[0]["zulip_update_announcements_stream"] = stream["id"]

        streams.append(stream)

    return streams


def convert_stream_subscription_data(
    user_id_to_user_map: dict[str, dict[str, Any]],
    dsc_id_to_dsc_map: dict[str, dict[str, Any]],
    zerver_stream: list[ZerverFieldsT],
    stream_id_mapper: IdMapper[str],
    user_id_mapper: IdMapper[str],
    subscriber_handler: SubscriberHandler[str],
) -> None:
    stream_members_map: dict[int, set[int]] = {}

    for rc_user_id, user_dict in user_id_to_user_map.items():
        if not user_dict.get("__rooms"):
            continue

        for channel in user_dict["__rooms"]:
            if channel in dsc_id_to_dsc_map:
                # Ignore discussion rooms as these are not
                # imported as streams, but topics.
                continue
            stream_id = stream_id_mapper.get(channel)
            if stream_id not in stream_members_map:
                stream_members_map[stream_id] = set()
            stream_members_map[stream_id].add(user_id_mapper.get(rc_user_id))

    for stream in zerver_stream:
        if stream["id"] in stream_members_map:
            users = stream_members_map[stream["id"]]
        else:
            users = set()
        subscriber_handler.set_info(users=users, stream_id=stream["id"])


def convert_direct_message_group_data(
    direct_message_group_id_to_direct_message_group_map: dict[str, dict[str, Any]],
    direct_message_group_id_mapper: IdMapper[str],
    user_id_mapper: IdMapper[str],
    subscriber_handler: SubscriberHandler[str],
    realm_id: int | None = None,
    domain_name: str | None = None,
    user_handler: UserHandler | None = None,
) -> list[ZerverFieldsT]:
    zerver_direct_message_group: list[ZerverFieldsT] = []

    for (
        rc_direct_message_group_id,
        direct_message_group_dict,
    ) in direct_message_group_id_to_direct_message_group_map.items():
        direct_message_group_id = direct_message_group_id_mapper.get(rc_direct_message_group_id)
        direct_message_group = build_direct_message_group(
            direct_message_group_id, len(direct_message_group_dict["uids"])
        )
        zerver_direct_message_group.append(direct_message_group)

        direct_message_group_user_ids: set[int] = set()
        for rc_user_id in direct_message_group_dict["uids"]:
            if not user_id_mapper.has(rc_user_id) and user_handler is not None:
                assert realm_id is not None and domain_name is not None
                user_id = create_deleted_user(
                    rc_user_id=rc_user_id,
                    date_joined=float(direct_message_group_dict["ts"].timestamp()),
                    realm_id=realm_id,
                    domain_name=domain_name,
                    user_handler=user_handler,
                    user_id_mapper=user_id_mapper,
                )
            else:
                user_id = user_id_mapper.get(rc_user_id)
            direct_message_group_user_ids.add(user_id)

        subscriber_handler.set_info(
            users=direct_message_group_user_ids,
            direct_message_group_id=direct_message_group_id,
        )

    return zerver_direct_message_group


def build_custom_emoji(
    realm_id: int, custom_emoji_data: dict[str, list[dict[str, Any]]], output_dir: str
) -> list[ZerverFieldsT]:
    logging.info("Starting to process custom emoji")

    emoji_folder = os.path.join(output_dir, "emoji")
    os.makedirs(emoji_folder, exist_ok=True)

    zerver_realmemoji: list[ZerverFieldsT] = []
    emoji_records: list[ZerverFieldsT] = []

    # Map emoji file_id to emoji file data
    emoji_file_data = defaultdict(list)
    object_id_to_filename = {}
    for emoji_file in custom_emoji_data["file"]:
        if isinstance(emoji_file["_id"], bson.objectid.ObjectId):  # nocoverage
            object_id_to_filename[str(emoji_file["_id"])] = emoji_file["filename"]
    for emoji_chunk in sorted(custom_emoji_data["chunk"], key=lambda c: c["n"]):
        file_id = str(emoji_chunk["files_id"])
        emoji_file_data[object_id_to_filename.get(file_id, file_id)].append(emoji_chunk["data"])

    for rc_emoji in custom_emoji_data["emoji"]:
        emoji_filename = sanitize_name(f"{rc_emoji['name']}.{rc_emoji['extension']}")
        emoji_data = b"".join(emoji_file_data[emoji_filename])

        target_sub_path = RealmEmoji.PATH_ID_TEMPLATE.format(
            realm_id=realm_id,
            emoji_file_name=emoji_filename,
        )
        target_path = os.path.join(emoji_folder, target_sub_path)

        os.makedirs(os.path.dirname(target_path), exist_ok=True)
        with open(target_path, "wb") as e_file:
            e_file.write(emoji_data)

        emoji_aliases = [rc_emoji["name"]]
        emoji_aliases.extend(rc_emoji["aliases"])

        for alias in emoji_aliases:
            emoji_record = dict(
                path=target_sub_path,
                s3_path=target_sub_path,
                file_name=emoji_filename,
                realm_id=realm_id,
                name=alias,
            )
            emoji_records.append(emoji_record)

            realmemoji = build_realm_emoji(
                realm_id=realm_id,
                name=alias,
                id=NEXT_ID("realmemoji"),
                file_name=emoji_filename,
            )
            zerver_realmemoji.append(realmemoji)

    create_converted_data_files(emoji_records, output_dir, "/emoji/records.json")
    logging.info("Done processing emoji")

    return zerver_realmemoji


def build_reactions(
    total_reactions: list[ZerverFieldsT],
    reactions: list[dict[str, Any]],
    message_id: int,
    zerver_realmemoji: list[ZerverFieldsT],
) -> None:
    realmemoji = {}
    for emoji in zerver_realmemoji:
        realmemoji[emoji["name"]] = emoji["id"]

    # For the Unicode emoji codes, we use equivalent of
    # function 'emoji_name_to_emoji_code' in 'zerver/lib/emoji' here
    for reaction_dict in reactions:
        emoji_name = reaction_dict["name"]
        user_id = reaction_dict["user_id"]
        # Check in realm emoji
        if emoji_name in realmemoji:
            emoji_code = realmemoji[emoji_name]
            reaction_type = Reaction.REALM_EMOJI
        # Check in Unicode emoji
        elif emoji_name in name_to_codepoint:
            emoji_code = name_to_codepoint[emoji_name]
            reaction_type = Reaction.UNICODE_EMOJI
        else:  # nocoverage
            continue

        reaction_id = NEXT_ID("reaction")
        reaction = Reaction(
            id=reaction_id,
            emoji_code=emoji_code,
            emoji_name=emoji_name,
            reaction_type=reaction_type,
        )

        reaction_dict = model_to_dict(reaction, exclude=["message", "user_profile"])
        reaction_dict["message"] = message_id
        reaction_dict["user_profile"] = user_id
        total_reactions.append(reaction_dict)


def process_message_attachment(
    upload: dict[str, Any],
    realm_id: int,
    message_id: int,
    user_id: int,
    zerver_attachment: list[AttachmentRecordData],
    uploads_list: list[UploadRecordData],
    attachment_lookup: Callable[[str], tuple[dict[str, Any], Iterator[bytes]] | None],
    output_dir: str,
) -> tuple[str, bool]:
    attachment_data = attachment_lookup(upload["_id"])
    if attachment_data is None:
        logging.info("Skipping unknown attachment of message_id: %s", message_id)
        return "", False

    if "type" not in upload:  # nocoverage
        logging.info("Skipping attachment without type of message_id: %s", message_id)
        return "", False

    upload_file_data, content_iterator = attachment_data
    file_name = upload["name"]
    file_ext = f".{upload['type'].split('/')[-1]}"

    has_image = False
    if file_ext.lower() in IMAGE_EXTENSIONS:
        has_image = True

    try:
        sanitized_name = sanitize_name(file_name)
    except AssertionError:  # nocoverage
        logging.info("Replacing invalid attachment name with random uuid: %s", file_name)
        sanitized_name = uuid.uuid4().hex

    if len(sanitized_name.encode("utf-8")) >= 255:  # nocoverage
        logging.info("Replacing too long attachment name with random uuid: %s", file_name)
        sanitized_name = uuid.uuid4().hex

    attachment_link = get_attachment_path_and_content(
        link_name=file_name, filename=file_name, realm_id=realm_id
    )

    # Build the attachment from chunks and save it to s3_path.
    file_out_path = os.path.join(output_dir, "uploads", attachment_link.path_id)
    os.makedirs(os.path.dirname(file_out_path), exist_ok=True)
    with open(file_out_path, "wb") as upload_file:
        upload_file.writelines(content_iterator)

    attachment_content = (
        f"{upload_file_data.get('description', '')}\n\n{attachment_link.markdown_link}"
    )

    fileinfo = {
        "name": file_name,
        "size": upload_file_data["size"],
        "created": float(upload_file_data["_updatedAt"].timestamp()),
    }

    uploads_list.append(
        UploadRecordData(
            content_type=upload["type"],
            last_modified=fileinfo["created"],
            path=attachment_link.path_id,
            realm_id=realm_id,
            s3_path=attachment_link.path_id,
            size=fileinfo["size"],
            user_profile_id=user_id,
        )
    )

    build_attachment(
        realm_id=realm_id,
        message_ids={message_id},
        user_id=user_id,
        fileinfo=fileinfo,
        s3_path=attachment_link.path_id,
        zerver_attachment=zerver_attachment,
    )

    return attachment_content, has_image


def process_raw_message_batch(
    realm_id: int,
    raw_messages: tuple[dict[str, Any], ...],
    subscriber_map: dict[int, set[int]],
    user_handler: UserHandler,
    output_dir: str,
    zerver_realmemoji: list[ZerverFieldsT],
    total_reactions: list[ZerverFieldsT],
    uploads_list: list[UploadRecordData],
    zerver_attachment: list[AttachmentRecordData],
    attachment_lookup: Callable[[str], tuple[dict[str, Any], Iterator[bytes]] | None],
) -> None:
    def fix_mentions(
        content: str, mention_user_ids: set[int], rc_channel_mention_data: list[dict[str, str]]
    ) -> str:
        # Fix user mentions
        for user_id in mention_user_ids:
            user = user_handler.get_user(user_id=user_id)
            rc_mention = "@{short_name}".format(**user)
            zulip_mention = "@**{full_name}**".format(**user)
            content = content.replace(rc_mention, zulip_mention)

        content = content.replace("@all", "@**all**")
        # We don't have an equivalent for Rocket.Chat's @here mention
        # which mentions all users active in the channel.
        content = content.replace("@here", "@**all**")

        # Fix channel mentions
        for mention_data in rc_channel_mention_data:
            rc_mention = mention_data["rc_mention"]
            zulip_mention = mention_data["zulip_mention"]
            content = content.replace(rc_mention, zulip_mention)

        return content

    user_mention_map: dict[int, set[int]] = {}
    wildcard_mention_map: dict[int, bool] = {}
    zerver_message: list[ZerverFieldsT] = []

    for raw_message in raw_messages:
        message_id = NEXT_ID("message")
        mention_user_ids = raw_message["mention_user_ids"]
        user_mention_map[message_id] = mention_user_ids
        wildcard_mention_map[message_id] = raw_message["wildcard_mention"]

        content = fix_mentions(
            content=raw_message["content"],
            mention_user_ids=mention_user_ids,
            rc_channel_mention_data=raw_message["rc_channel_mention_data"],
        )

        date_sent = raw_message["date_sent"]
        sender_user_id = raw_message["sender_id"]
        recipient_id = raw_message["recipient_id"]

        rendered_content = None

        has_attachment = False
        has_image = False
        has_link = raw_message["has_link"]
        is_channel_message = raw_message["is_channel_message"]

        if "file" in raw_message:
            has_attachment = True
            has_link = True

            attachment_content, has_image = process_message_attachment(
                upload=raw_message["file"],
                realm_id=realm_id,
                message_id=message_id,
                user_id=sender_user_id,
                uploads_list=uploads_list,
                zerver_attachment=zerver_attachment,
                attachment_lookup=attachment_lookup,
                output_dir=output_dir,
            )

            content += attachment_content

        topic_name = raw_message["topic_name"]

        message = build_message(
            content=content,
            message_id=message_id,
            date_sent=date_sent,
            recipient_id=recipient_id,
            realm_id=realm_id,
            rendered_content=rendered_content,
            topic_name=topic_name,
            user_id=sender_user_id,
            is_channel_message=is_channel_message,
            has_image=has_image,
            has_link=has_link,
            has_attachment=has_attachment,
            is_direct_message_type=not is_channel_message,
        )
        zerver_message.append(message)
        build_reactions(
            total_reactions=total_reactions,
            reactions=raw_message["reactions"],
            message_id=message_id,
            zerver_realmemoji=zerver_realmemoji,
        )

    zerver_usermessage = make_user_messages(
        zerver_message=zerver_message,
        subscriber_map=subscriber_map,
        mention_map=user_mention_map,
        wildcard_mention_map=wildcard_mention_map,
    )

    message_json = dict(
        zerver_message=zerver_message,
        zerver_usermessage=zerver_usermessage,
    )

    dump_file_id = NEXT_ID("dump_file_id" + str(realm_id))
    message_file = f"/messages-{dump_file_id:06}.json"
    create_converted_data_files(message_json, output_dir, message_file)


def get_topic_name(
    message: dict[str, Any],
    dsc_id_to_dsc_map: dict[str, dict[str, Any]],
    thread_id_mapper: IdMapper[str],
    is_pm_data: bool = False,
) -> str:
    if is_pm_data:
        return ""
    elif message["rid"] in dsc_id_to_dsc_map:
        dsc_channel_name = dsc_id_to_dsc_map[message["rid"]]["fname"]
        return truncate_name(f"{dsc_channel_name} (Imported from Rocket.Chat)", message["rid"])
    elif message.get("replies"):
        # Message is the start of a thread
        thread_id = thread_id_mapper.get(message["_id"])
        return truncate_name(f"Thread {thread_id} (Imported from Rocket.Chat)", message["_id"])
    elif message.get("tmid"):
        # Message is a part of a thread
        thread_id = thread_id_mapper.get(message["tmid"])
        return truncate_name(f"Thread {thread_id} (Imported from Rocket.Chat)", message["tmid"])
    else:
        # Normal channel message
        return "Imported from Rocket.Chat"


def process_messages(
    realm_id: int,
    domain_name: str,
    rocketchat_messages: Iterator[dict[str, Any]],
    subscriber_map: dict[int, set[int]],
    username_to_user_id_map: dict[str, str],
    user_id_mapper: IdMapper[str],
    user_handler: UserHandler,
    user_id_to_recipient_id: dict[int, int],
    stream_id_mapper: IdMapper[str],
    stream_id_to_recipient_id: dict[int, int],
    direct_message_group_id_mapper: IdMapper[str],
    direct_message_group_id_to_recipient_id: dict[int, int],
    thread_id_mapper: IdMapper[str],
    room_id_to_room_map: dict[str, dict[str, Any]],
    dsc_id_to_dsc_map: dict[str, dict[str, Any]],
    direct_id_to_direct_map: dict[str, dict[str, Any]],
    direct_message_group_id_to_direct_message_group_map: dict[str, dict[str, Any]],
    livechat_id_to_livechat_map: dict[str, dict[str, Any]],
    zerver_realmemoji: list[ZerverFieldsT],
    total_reactions: list[ZerverFieldsT],
    uploads_list: list[UploadRecordData],
    zerver_attachment: list[AttachmentRecordData],
    attachment_lookup: Callable[[str], tuple[dict[str, Any], Iterator[bytes]] | None],
    output_dir: str,
) -> None:
    private_channels_set = {
        *direct_id_to_direct_map,
        *direct_message_group_id_to_direct_message_group_map,
    }

    def list_reactions(reactions: dict[str, dict[str, Any]]) -> list[dict[str, Any]]:
        # List of dictionaries of form:
        # {"name": "smile", "user_id": 2}
        reactions_list: list[dict[str, Any]] = []
        for react_code in reactions:
            name = react_code.split(":")[1]
            usernames = reactions[react_code]["usernames"]

            for username in usernames:
                if username not in username_to_user_id_map:  # nocoverage
                    # This can happen with production data when old user names no longer exist. We cannot do
                    # much about it here so we just ignore the unknown user name.
                    continue

                rc_user_id = username_to_user_id_map[username]
                user_id = user_id_mapper.get(rc_user_id)
                reactions_list.append({"name": name, "user_id": user_id})

        return reactions_list

    def list_channel_mentions(message: dict[str, Any]) -> list[dict[str, str]]:
        channel_mentions: list[dict[str, str]] = []
        for mention in message.get("channels", []):
            mention_rc_channel_id = mention["_id"]
            mention_rc_channel_name = mention["name"]
            rc_mention = f"#{mention_rc_channel_name}"

            if mention_rc_channel_id in room_id_to_room_map:
                # Channel is converted to a stream.
                rc_channel = room_id_to_room_map[mention_rc_channel_id]
                converted_stream_name = get_stream_name(rc_channel)

                zulip_mention = f"#**{converted_stream_name}**"
            elif mention_rc_channel_id in dsc_id_to_dsc_map:
                # Channel is a discussion and is converted to a topic.
                dsc_channel = dsc_id_to_dsc_map[mention_rc_channel_id]
                parent_channel_id = dsc_channel["prid"]
                if (
                    parent_channel_id in direct_id_to_direct_map
                    or parent_channel_id in direct_message_group_id_to_direct_message_group_map
                ):
                    # Discussion belongs to a direct channel and thus, should not be
                    # linked.

                    # This logging statement serves the side benefit of avoiding the
                    # CPython optimization for `continue` so that the coverage reports
                    # aren't misleading.
                    logging.info(
                        "skipping direct messages discussion mention: %s", dsc_channel["fname"]
                    )
                    continue

                converted_topic_name = get_topic_name(
                    message={"rid": mention_rc_channel_id},
                    dsc_id_to_dsc_map=dsc_id_to_dsc_map,
                    thread_id_mapper=thread_id_mapper,
                )

                parent_rc_channel = room_id_to_room_map[parent_channel_id]
                parent_stream_name = get_stream_name(parent_rc_channel)

                zulip_mention = f"#**{parent_stream_name}>{converted_topic_name}**"
            else:  # nocoverage
                logging.info("Failed to map mention '%s' to zulip syntax.", mention)
                continue

            mention_data = {"rc_mention": rc_mention, "zulip_mention": zulip_mention}
            channel_mentions.append(mention_data)
        return channel_mentions

    def messages_to_dict(rocketchat_messages: Iterator[dict[str, Any]]) -> Iterator[dict[str, Any]]:
        for message in rocketchat_messages:
            if message.get("t") is not None:
                # Messages with a type are system notifications like user_joined
                # that we don't include.
                continue
            if not message.get("rid"):  # nocoverage
                # Message does not belong to any channel (might be
                # related to livechat), so ignore all such messages.
                continue
            if message["rid"] in dsc_id_to_dsc_map:
                parent_channel_id = dsc_id_to_dsc_map[message["rid"]]["prid"]
                if parent_channel_id in private_channels_set:
                    # Messages in discussions originating from direct channels
                    # are treated as if they were posted in the parent direct
                    # channel only.  This mutates the dict yielded by the
                    # streaming BSON parser, which is safe since each
                    # iteration yields a fresh dict.
                    message["rid"] = parent_channel_id
            if message["rid"] in livechat_id_to_livechat_map:
                # TODO: Handle livechat messages
                continue

            rc_sender_id = message["u"]["_id"]
            if not user_id_mapper.has(rc_sender_id):
                sender_id = create_deleted_user(
                    rc_user_id=rc_sender_id,
                    date_joined=float(message["ts"].timestamp()),
                    realm_id=realm_id,
                    domain_name=domain_name,
                    user_handler=user_handler,
                    user_id_mapper=user_id_mapper,
                )
            else:
                sender_id = user_id_mapper.get(rc_sender_id)
            if "msg" in message:
                content = message["msg"]
            else:  # nocoverage
                content = "This message imported from Rocket.Chat had no body in the data export."
                logging.info(
                    "Message %s contains no message content: %s",
                    message["_id"],
                    message,
                )

            message_dict = dict(
                sender_id=sender_id,
                content=content,
                date_sent=int(message["ts"].timestamp()),
                reactions=list_reactions(message.get("reactions", [])),
                has_link=bool(message.get("urls")),
            )

            # Add recipient_id to message_dict
            if message["rid"] in private_channels_set:
                # Message is in a 1:1 or group direct message.
                rc_channel_id = message["rid"]
                message_dict["is_channel_message"] = False
                assert rc_channel_id in direct_message_group_id_to_direct_message_group_map
                direct_message_group_id = direct_message_group_id_mapper.get(rc_channel_id)
                message_dict["recipient_id"] = direct_message_group_id_to_recipient_id[
                    direct_message_group_id
                ]
            elif message["rid"] in dsc_id_to_dsc_map:
                # Message is in a discussion
                message_dict["is_channel_message"] = True
                dsc_channel = dsc_id_to_dsc_map[message["rid"]]
                parent_channel_id = dsc_channel["prid"]
                stream_id = stream_id_mapper.get(parent_channel_id)
                message_dict["recipient_id"] = stream_id_to_recipient_id[stream_id]
            else:
                message_dict["is_channel_message"] = True
                stream_id = stream_id_mapper.get(message["rid"])
                message_dict["recipient_id"] = stream_id_to_recipient_id[stream_id]

            # Add topic name to message_dict
            message_dict["topic_name"] = get_topic_name(
                message, dsc_id_to_dsc_map, thread_id_mapper, not message_dict["is_channel_message"]
            )

            # Add user mentions to message_dict
            mention_user_ids = set()
            wildcard_mention = False
            for mention in message.get("mentions", []):
                mention_id = mention["_id"]
                if mention_id in ["all", "here"]:
                    wildcard_mention = True
                    continue
                if user_id_mapper.has(mention_id):
                    user_id = user_id_mapper.get(mention_id)
                    mention_user_ids.add(user_id)
                else:  # nocoverage
                    logging.info(
                        "Message %s contains mention of unknown user %s: %s",
                        message["_id"],
                        mention_id,
                        mention,
                    )

            message_dict["mention_user_ids"] = mention_user_ids
            message_dict["wildcard_mention"] = wildcard_mention
            message_dict["rc_channel_mention_data"] = list_channel_mentions(message)

            # Add uploaded file (attachment) to message_dict
            if message.get("file"):
                message_dict["file"] = message["file"]

            yield message_dict

    for message_batch in batched(messages_to_dict(rocketchat_messages), n=MESSAGE_BATCH_SIZE):
        process_raw_message_batch(
            realm_id=realm_id,
            raw_messages=message_batch,
            subscriber_map=subscriber_map,
            user_handler=user_handler,
            output_dir=output_dir,
            zerver_realmemoji=zerver_realmemoji,
            total_reactions=total_reactions,
            uploads_list=uploads_list,
            zerver_attachment=zerver_attachment,
            attachment_lookup=attachment_lookup,
        )


def map_receiver_id_to_recipient_id(
    zerver_recipient: list[ZerverFieldsT],
    stream_id_to_recipient_id: dict[int, int],
    direct_message_group_id_to_recipient_id: dict[int, int],
    user_id_to_recipient_id: dict[int, int],
) -> None:
    # receiver_id represents stream_id/direct_message_group_id/user_id
    for recipient in zerver_recipient:
        if recipient["type"] == Recipient.STREAM:
            stream_id_to_recipient_id[recipient["type_id"]] = recipient["id"]
        elif recipient["type"] == Recipient.DIRECT_MESSAGE_GROUP:
            direct_message_group_id_to_recipient_id[recipient["type_id"]] = recipient["id"]


def categorize_channels_and_map_with_id(
    channel_data: list[dict[str, Any]],
    room_id_to_room_map: dict[str, dict[str, Any]],
    team_id_to_team_map: dict[str, dict[str, Any]],
    dsc_id_to_dsc_map: dict[str, dict[str, Any]],
    direct_id_to_direct_map: dict[str, dict[str, Any]],
    direct_message_group_id_to_direct_message_group_map: dict[str, dict[str, Any]],
    livechat_id_to_livechat_map: dict[str, dict[str, Any]],
) -> None:
    direct_message_group_hashed_channels: dict[frozenset[str], Any] = {}
    for channel in channel_data:
        if channel.get("prid"):
            dsc_id_to_dsc_map[channel["_id"]] = channel
        elif channel["t"] == "d":
            direct_message_group_members = frozenset(channel["uids"])
            logging.info("Direct message group channel found. UIDs: %r", channel["uids"])

            if channel["msgs"] == 0:  # nocoverage
                # Rocket.Chat exports in the wild sometimes
                # contain duplicates of real direct message
                # groups, with no messages in the duplicate.
                # We ignore these minor database corruptions
                # in the Rocket.Chat export. Doing so is safe,
                # because a direct message group with no message
                # history has no value in Zulip's data model.
                logging.debug("Skipping direct message group with 0 messages: %s", channel)
            elif direct_message_group_members in direct_message_group_hashed_channels:  # nocoverage
                logging.info(
                    "Mapping direct message group %r to existing channel: %s",
                    direct_message_group_members,
                    direct_message_group_hashed_channels[direct_message_group_members],
                )
                direct_message_group_id_to_direct_message_group_map[channel["_id"]] = (
                    direct_message_group_hashed_channels[direct_message_group_members]
                )

                # Ideally, we'd merge the duplicate direct message
                # groups. Doing so correctly requires special
                # handling in convert_direct_message_group_data()
                # and on the message import side as well, since
                # those appear to be mapped via rocketchat channel
                # IDs and not all of that information is resolved
                # via the direct_message_group_id_to_direct_message_group_map.
                #
                # For now, just throw an exception here rather
                # than during the import process.
                raise NotImplementedError(
                    "Mapping multiple direct message groups with messages to one is not fully implemented yet"
                )
            else:
                direct_message_group_id_to_direct_message_group_map[channel["_id"]] = channel
                direct_message_group_hashed_channels[direct_message_group_members] = channel
        elif channel["t"] == "l":
            livechat_id_to_livechat_map[channel["_id"]] = channel
        else:
            room_id_to_room_map[channel["_id"]] = channel
            if channel.get("teamMain"):
                team_id_to_team_map[channel["teamId"]] = channel


def map_username_to_user_id(user_id_to_user_map: dict[str, dict[str, Any]]) -> dict[str, str]:
    username_to_user_id_map: dict[str, str] = {}
    for user_id, user_dict in user_id_to_user_map.items():
        username_to_user_id_map[user_dict["username"]] = user_id
    return username_to_user_id_map


def map_user_id_to_user(user_data_list: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    user_id_to_user_map = {}
    for user in user_data_list:
        user_id_to_user_map[user["_id"]] = user
    return user_id_to_user_map


def rocketchat_data_to_dict(
    rocketchat_data_dir: str, sections: list[str] | None = None
) -> dict[str, Any]:
    """Reads Rocket.Chat data from its BSON files for the requested sections of the
    export. Defaults to fetching everything, which is convenient for tests, but
    we prefer to fetch only those sections that are needed for a given stage to
    provide a faster debug cycle for metadata data corruption issues.
    """
    rocketchat_data: dict[str, Any] = {}

    if sections is None or "instance" in sections:
        rocketchat_data["instance"] = []
        with open(os.path.join(rocketchat_data_dir, "instances.bson"), "rb") as fcache:
            rocketchat_data["instance"] = bson.decode_all(fcache.read(), bson_codec_options)

    if sections is None or "user" in sections:
        rocketchat_data["user"] = []
        with open(os.path.join(rocketchat_data_dir, "users.bson"), "rb") as fcache:
            rocketchat_data["user"] = bson.decode_all(fcache.read(), bson_codec_options)

    if sections is None or "avatar" in sections:
        rocketchat_data["avatar"] = {"avatar": [], "file": [], "chunk": []}
        with open(os.path.join(rocketchat_data_dir, "rocketchat_avatars.bson"), "rb") as fcache:
            rocketchat_data["avatar"]["avatar"] = bson.decode_all(fcache.read(), bson_codec_options)

        if rocketchat_data["avatar"]["avatar"]:
            with open(
                os.path.join(rocketchat_data_dir, "rocketchat_avatars.files.bson"), "rb"
            ) as fcache:
                rocketchat_data["avatar"]["file"] = bson.decode_all(
                    fcache.read(), bson_codec_options
                )

            with open(
                os.path.join(rocketchat_data_dir, "rocketchat_avatars.chunks.bson"), "rb"
            ) as fcache:
                rocketchat_data["avatar"]["chunk"] = bson.decode_all(
                    fcache.read(), bson_codec_options
                )

    if sections is None or "room" in sections:
        rocketchat_data["room"] = []
        with open(os.path.join(rocketchat_data_dir, "rocketchat_room.bson"), "rb") as fcache:
            rocketchat_data["room"] = bson.decode_all(fcache.read(), bson_codec_options)

    if sections is None or "custom_emoji" in sections:
        rocketchat_data["custom_emoji"] = {"emoji": [], "file": [], "chunk": []}
        with open(
            os.path.join(rocketchat_data_dir, "rocketchat_custom_emoji.bson"), "rb"
        ) as fcache:
            rocketchat_data["custom_emoji"]["emoji"] = bson.decode_all(
                fcache.read(), bson_codec_options
            )

        if rocketchat_data["custom_emoji"]["emoji"]:
            with open(os.path.join(rocketchat_data_dir, "custom_emoji.files.bson"), "rb") as fcache:
                rocketchat_data["custom_emoji"]["file"] = bson.decode_all(
                    fcache.read(), bson_codec_options
                )

            with open(
                os.path.join(rocketchat_data_dir, "custom_emoji.chunks.bson"), "rb"
            ) as fcache:
                rocketchat_data["custom_emoji"]["chunk"] = bson.decode_all(
                    fcache.read(), bson_codec_options
                )

    return rocketchat_data


def do_convert_data(rocketchat_data_dir: str, output_dir: str) -> None:
    # Get all required exported data in a dictionary

    # Subdomain is set by the user while running the import command
    realm_subdomain = ""
    realm_id = 0
    domain_name = settings.EXTERNAL_HOST

    rocketchat_instance_data = rocketchat_data_to_dict(rocketchat_data_dir, ["instance"])[
        "instance"
    ][0]
    realm = make_realm(realm_id, realm_subdomain, domain_name, rocketchat_instance_data)

    rocketchat_user_data = rocketchat_data_to_dict(rocketchat_data_dir, ["user"])["user"]
    user_id_to_user_map: dict[str, dict[str, Any]] = map_user_id_to_user(rocketchat_user_data)
    username_to_user_id_map: dict[str, str] = map_username_to_user_id(user_id_to_user_map)

    user_handler = UserHandler()
    subscriber_handler = SubscriberHandler[str]()
    user_id_mapper = IdMapper[str]()
    stream_id_mapper = IdMapper[str]()
    direct_message_group_id_mapper = IdMapper[str]()
    thread_id_mapper = IdMapper[str]()

    process_users(
        user_id_to_user_map=user_id_to_user_map,
        realm_id=realm_id,
        domain_name=domain_name,
        user_handler=user_handler,
        user_id_mapper=user_id_mapper,
    )

    rocketchat_emoji_data = rocketchat_data_to_dict(rocketchat_data_dir, ["custom_emoji"])[
        "custom_emoji"
    ]
    zerver_realmemoji = build_custom_emoji(
        realm_id=realm_id,
        custom_emoji_data=rocketchat_emoji_data,
        output_dir=output_dir,
    )
    realm["zerver_realmemoji"] = zerver_realmemoji

    room_id_to_room_map: dict[str, dict[str, Any]] = {}
    team_id_to_team_map: dict[str, dict[str, Any]] = {}
    dsc_id_to_dsc_map: dict[str, dict[str, Any]] = {}
    direct_id_to_direct_map: dict[str, dict[str, Any]] = {}
    direct_message_group_id_to_direct_message_group_map: dict[str, dict[str, Any]] = {}
    livechat_id_to_livechat_map: dict[str, dict[str, Any]] = {}

    rocketchat_room_data = rocketchat_data_to_dict(rocketchat_data_dir, ["room"])["room"]
    categorize_channels_and_map_with_id(
        channel_data=rocketchat_room_data,
        room_id_to_room_map=room_id_to_room_map,
        team_id_to_team_map=team_id_to_team_map,
        dsc_id_to_dsc_map=dsc_id_to_dsc_map,
        direct_id_to_direct_map=direct_id_to_direct_map,
        direct_message_group_id_to_direct_message_group_map=direct_message_group_id_to_direct_message_group_map,
        livechat_id_to_livechat_map=livechat_id_to_livechat_map,
    )

    zerver_stream = convert_channel_data(
        realm=realm,
        room_id_to_room_map=room_id_to_room_map,
        team_id_to_team_map=team_id_to_team_map,
        stream_id_mapper=stream_id_mapper,
        realm_id=realm_id,
    )
    realm["zerver_stream"] = zerver_stream

    # Add stream subscription data to `subscriber_handler`
    convert_stream_subscription_data(
        user_id_to_user_map=user_id_to_user_map,
        dsc_id_to_dsc_map=dsc_id_to_dsc_map,
        zerver_stream=zerver_stream,
        stream_id_mapper=stream_id_mapper,
        user_id_mapper=user_id_mapper,
        subscriber_handler=subscriber_handler,
    )

    zerver_direct_message_group = convert_direct_message_group_data(
        direct_message_group_id_to_direct_message_group_map=direct_message_group_id_to_direct_message_group_map,
        direct_message_group_id_mapper=direct_message_group_id_mapper,
        user_id_mapper=user_id_mapper,
        subscriber_handler=subscriber_handler,
        realm_id=realm_id,
        domain_name=domain_name,
        user_handler=user_handler,
    )
    realm["zerver_huddle"] = zerver_direct_message_group

    all_users = user_handler.get_all_users()

    zerver_recipient = build_recipients(
        zerver_userprofile=all_users,
        zerver_stream=zerver_stream,
        zerver_direct_message_group=zerver_direct_message_group,
    )
    realm["zerver_recipient"] = zerver_recipient

    stream_subscriptions = build_stream_subscriptions(
        get_users=subscriber_handler.get_users,
        zerver_recipient=zerver_recipient,
        zerver_stream=zerver_stream,
    )

    direct_message_group_subscriptions = build_direct_message_group_subscriptions(
        get_users=subscriber_handler.get_users,
        zerver_recipient=zerver_recipient,
        zerver_direct_message_group=zerver_direct_message_group,
    )

    zerver_subscription = stream_subscriptions + direct_message_group_subscriptions
    realm["zerver_subscription"] = zerver_subscription

    subscriber_map = make_subscriber_map(
        zerver_subscription=zerver_subscription,
    )

    stream_id_to_recipient_id: dict[int, int] = {}
    direct_message_group_id_to_recipient_id: dict[int, int] = {}
    user_id_to_recipient_id: dict[int, int] = {}

    map_receiver_id_to_recipient_id(
        zerver_recipient=zerver_recipient,
        stream_id_to_recipient_id=stream_id_to_recipient_id,
        direct_message_group_id_to_recipient_id=direct_message_group_id_to_recipient_id,
        user_id_to_recipient_id=user_id_to_recipient_id,
    )

    total_reactions: list[ZerverFieldsT] = []
    uploads_list: list[UploadRecordData] = []
    zerver_attachment: list[AttachmentRecordData] = []

    def message_stream() -> Iterator[dict[str, Any]]:
        with open(f"{rocketchat_data_dir}/rocketchat_message.bson", "rb") as message_file:
            yield from KeyValueBSONInput(fh=message_file)

    with (
        open(os.path.join(rocketchat_data_dir, "rocketchat_uploads.bson"), "rb") as uploads_fh,
        open(
            os.path.join(rocketchat_data_dir, "rocketchat_uploads.chunks.bson"), "rb"
        ) as chunks_fh,
    ):
        # Build indexes in a single pass over each file.  Upload
        # metadata is small (no binary blobs), so we store it fully.
        # For chunks, we store only (n, file_offset) per chunk —
        # reading just the first few hundred bytes of each document
        # header and seeking past the large binary data payloads.
        upload_index: dict[str, dict[str, Any]] = {}
        for doc in KeyValueBSONInput(fh=uploads_fh):
            upload_index[doc["_id"]] = doc

        chunk_index = _build_chunk_index(chunks_fh)

        def attachment_lookup(file_id: str) -> tuple[dict[str, Any], Iterator[bytes]] | None:
            if file_id not in upload_index:  # nocoverage
                return None

            def iterate_chunks() -> Iterator[bytes]:
                for _n, offset in chunk_index.get(file_id, []):
                    chunks_fh.seek(offset)
                    doc = KeyValueBSONInput(fh=chunks_fh).read()
                    if doc is not None:
                        yield doc.get("data", b"")

            return upload_index[file_id], iterate_chunks()

        process_messages(
            realm_id=realm_id,
            domain_name=domain_name,
            rocketchat_messages=message_stream(),
            subscriber_map=subscriber_map,
            username_to_user_id_map=username_to_user_id_map,
            user_id_mapper=user_id_mapper,
            user_handler=user_handler,
            user_id_to_recipient_id=user_id_to_recipient_id,
            stream_id_mapper=stream_id_mapper,
            stream_id_to_recipient_id=stream_id_to_recipient_id,
            direct_message_group_id_mapper=direct_message_group_id_mapper,
            direct_message_group_id_to_recipient_id=direct_message_group_id_to_recipient_id,
            thread_id_mapper=thread_id_mapper,
            room_id_to_room_map=room_id_to_room_map,
            dsc_id_to_dsc_map=dsc_id_to_dsc_map,
            direct_id_to_direct_map=direct_id_to_direct_map,
            direct_message_group_id_to_direct_message_group_map=direct_message_group_id_to_direct_message_group_map,
            livechat_id_to_livechat_map=livechat_id_to_livechat_map,
            zerver_realmemoji=zerver_realmemoji,
            total_reactions=total_reactions,
            uploads_list=uploads_list,
            zerver_attachment=zerver_attachment,
            attachment_lookup=attachment_lookup,
            output_dir=output_dir,
        )
    realm["zerver_reaction"] = total_reactions
    realm["zerver_userprofile"] = user_handler.get_all_users()
    realm["sort_by_date"] = True

    create_converted_data_files(realm, output_dir, "/realm.json")
    # TODO: Add support for importing avatars
    create_converted_data_files([], output_dir, "/avatars/records.json")

    # Import attachments
    attachment: dict[str, list[Any]] = {"zerver_attachment": zerver_attachment}
    create_converted_data_files(attachment, output_dir, "/attachment.json")
    create_converted_data_files(uploads_list, output_dir, "/uploads/records.json")

    do_common_export_processes(output_dir)

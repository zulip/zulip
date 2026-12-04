import orjson

from zerver.lib.test_classes import WebhookTestCase


class GoSquaredHookTests(WebhookTestCase):
    # Note: Include a test function per each distinct message condition your integration supports
    def test_traffic_message(self) -> None:
        expected_topic_name = "GoSquared - requestb.in"
        expected_message = (
            "[requestb.in](https://www.gosquared.com/now/GSN-595854-T) has 33 visitors online."
        )

        self.check_webhook(
            "traffic_spike",
            expected_topic_name,
            expected_message,
            content_type="application/x-www-form-urlencoded",
        )

    def test_chat_message(self) -> None:
        expected_topic_name = "Live chat session - Zulip Chat"
        expected_message = """
The visitor **John Smith** messaged:

```quote
Zulip is awesome!
```
""".strip()

        self.check_webhook(
            "chat_message",
            expected_topic_name,
            expected_message,
            content_type="application/x-www-form-urlencoded",
        )

    def test_chat_message_with_fences(self) -> None:
        payload = orjson.loads(self.get_body("chat_message"))
        payload["message"]["content"] = "Breaking out:\n```\n**Not quoted**"
        expected_topic_name = "Live chat session - Zulip Chat"
        expected_message = """
The visitor **John Smith** messaged:

````quote
Breaking out:
```
**Not quoted**
```
````
""".strip()

        self.check_webhook(
            "chat_message",
            expected_topic_name,
            expected_message,
            content_type="application/x-www-form-urlencoded",
            custom_payload=orjson.dumps(payload).decode(),
        )

from zerver.lib.test_classes import ZulipTestCase
from zerver.models.devices import Device


class TestDeviceRegistration(ZulipTestCase):
    def test_register_device(self) -> None:
        user = self.example_user("hamlet")

        self.assertEqual(Device.objects.count(), 0)

        result = self.api_post(user, "/api/v1/register_client_device")
        data = self.assert_json_success(result)
        self.assertIn("device_id", data)

        device = Device.objects.get(id=data["device_id"])
        self.assertEqual(device.user_id, user.id)

    def test_remove_device(self) -> None:
        user = self.example_user("hamlet")

        self.assertEqual(Device.objects.count(), 0)

        result = self.api_post(user, "/api/v1/register_client_device")
        data = self.assert_json_success(result)
        device = Device.objects.get(id=data["device_id"])

        result = self.api_post(user, "/api/v1/remove_client_device", {"device_id": device.id})
        self.assert_json_success(result)

        self.assertEqual(Device.objects.count(), 0)

    def test_remove_device_on_api_key_regeneration(self) -> None:
        user = self.example_user("hamlet")

        for _ in range(3):
            result = self.api_post(user, "/api/v1/register_client_device")
            self.assert_json_success(result)

        self.assertEqual(Device.objects.filter(user=user).count(), 3)

        # Verify all of the user's Device records deleted on API key
        # regeneration, to stop sending E2EE push notifications.
        result = self.api_post(user, "/api/v1/users/me/api_key/regenerate")
        self.assert_json_success(result)
        self.assertEqual(Device.objects.filter(user=user).count(), 0)

    def test_remove_device_invalid_id(self) -> None:
        user = self.example_user("hamlet")

        result = self.api_post(user, "/api/v1/remove_client_device", {"device_id": 999999})
        self.assert_json_error(result, "Invalid `device_id`")

        register_result = self.api_post(user, "/api/v1/register_client_device")
        device_id = self.assert_json_success(register_result)["device_id"]

        result = self.api_post(user, "/api/v1/remove_client_device", {"device_id": device_id})
        self.assert_json_success(result)
        self.assertEqual(Device.objects.filter(id=device_id).count(), 0)

        # Removing an already-removed device_id returns an error.
        result = self.api_post(user, "/api/v1/remove_client_device", {"device_id": device_id})
        self.assert_json_error(result, "Invalid `device_id`")

    def test_remove_other_user_device(self) -> None:
        hamlet = self.example_user("hamlet")
        cordelia = self.example_user("cordelia")

        register_result = self.api_post(hamlet, "/api/v1/register_client_device")
        device_id = self.assert_json_success(register_result)["device_id"]

        result = self.api_post(cordelia, "/api/v1/remove_client_device", {"device_id": device_id})
        self.assert_json_error(result, "Invalid `device_id`")
        self.assertTrue(Device.objects.filter(id=device_id, user=hamlet).exists())

    def test_device_endpoints_unauthenticated(self) -> None:
        result = self.client_post("/api/v1/register_client_device")
        self.assert_json_error(
            result, "Not logged in: API authentication or user session required", status_code=401
        )

        result = self.client_post("/api/v1/remove_client_device", {"device_id": 1})
        self.assert_json_error(
            result, "Not logged in: API authentication or user session required", status_code=401
        )

* `DELETE /realm/icon`, `DELETE /realm/logo`: These endpoints are now
  idempotent. Previously, calling them when the organization had not
  uploaded a custom icon or logo would still send a redundant
  `realm/update_dict` event to clients.

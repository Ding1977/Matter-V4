# Module graph

> Generated from package manifests; do not edit.

```mermaid
graph LR
  _matter_bot["@matter/bot"]
  _matter_bot_controller["@matter/bot-controller"]
  _matter_external["@matter/external"]
  _matter_external_controller["@matter/external-controller"]
  _matter_item["@matter/item"]
  _matter_item_controller["@matter/item-controller"]
  _matter_plugin_access["@matter/plugin-access"]
  _matter_plugin_comments["@matter/plugin-comments"]
  _matter_plugin_integration["@matter/plugin-integration"]
  _matter_plugin_notifications["@matter/plugin-notifications"]
  _matter_plugin_team["@matter/plugin-team"]
  _matter_ui_matter["@matter/ui-matter"]
  _matter_bot_controller --> _matter_bot
  _matter_bot_controller --> _matter_item
  _matter_external_controller --> _matter_external
  _matter_external_controller --> _matter_item
  _matter_item_controller --> _matter_item
  _matter_bot --> _matter_item
  _matter_ui_matter --> _matter_bot
  _matter_ui_matter --> _matter_external
  _matter_ui_matter --> _matter_item
  _matter_external --> _matter_bot
  _matter_external --> _matter_item
```

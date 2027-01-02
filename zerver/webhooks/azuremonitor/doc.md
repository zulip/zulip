# Zulip Azure Monitor integration

Get Zulip notifications for your [Azure Monitor][azure-monitor] metric
alerts!

{start_tabs}

1. {!create-an-incoming-webhook.md!}

1. {!generate-webhook-url-basic.md!}

1. Go to your [Azure portal](https://portal.azure.com). Navigate to
   **Monitor**, then **Alerts**, then **Action groups**. Select
   **Create**.

1. Enter an **Action group name** and **Display name**.

1. Go to the **Actions** tab. Set **Action type** to **Webhook**, enter
   a **Name**, and set **URI** to the URL generated above. Make sure
   **Enable the common alert schema** is set to **Yes**, and select
   **OK**.

1. Select **Review + create**, then **Create**.

1. Assign this action group to any metric alert rule you want Zulip
   notifications for.

{end_tabs}

{!congrats.md!}

![](/static/images/integrations/azuremonitor/001.png)

{!event-filtering-additional-feature.md!}

### Related documentation

- [Azure Monitor's action groups documentation][action-groups]

- [Azure Monitor's common alert schema documentation][common-alert-schema]

- [Creating a metric alert rule in Azure Monitor][metric-alert-rule]

{!webhooks-url-specification.md!}

[azure-monitor]: https://learn.microsoft.com/en-us/azure/azure-monitor/overview
[action-groups]: https://learn.microsoft.com/en-us/azure/azure-monitor/alerts/action-groups
[common-alert-schema]: https://learn.microsoft.com/en-us/azure/azure-monitor/alerts/alerts-common-schema
[metric-alert-rule]: https://learn.microsoft.com/en-us/azure/azure-monitor/alerts/alerts-create-metric-alert-rule

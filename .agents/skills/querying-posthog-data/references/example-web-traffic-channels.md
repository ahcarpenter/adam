# Web traffic channels (direct, organic search, etc)

Channels are the different sources that bring traffic to your website, e.g. Paid Search, Organic Social, Direct, etc.

Call `posthog:query-web-stats`:

```json
{
  "kind": "WebStatsTableQuery",
  "breakdownBy": "InitialChannelType",
  "dateRange": { "date_from": "-7d" }
}
```

Use `InitialReferringDomain` for referrers and `InitialUTMSource`, `InitialUTMMedium`, or `InitialUTMCampaign` for campaigns. For sign-ups by channel, add `"conversionGoal": { "customEventName": "signed_up" }`.

## SQL

Use SQL only for what the tool cannot express, such as a custom metric per channel or a join with another table. Keep the session's channel in the query: the referrer of a single pageview can give different numbers from the Web analytics dashboard. This query does not apply the project's test-account filters.

```sql
SELECT
    breakdown_value AS `context.columns.breakdown_value`,
    tuple(uniq(filtered_person_id), NULL) AS `context.columns.visitors`,
    tuple(sum(filtered_pageview_count), NULL) AS `context.columns.views`,
    divide(`context.columns.visitors`.1, sum(`context.columns.visitors`.1) OVER ()) AS `context.columns.ui_fill_fraction`
FROM
    (SELECT
        any(person_id) AS filtered_person_id,
        count() AS filtered_pageview_count,
        session.$channel_type AS breakdown_value,
        session.session_id AS session_id,
        any(session.$is_bounce) AS is_bounce,
        min(session.$start_timestamp) AS start_timestamp
    FROM
        events
    WHERE
        and(or(and(greaterOrEquals(timestamp, assumeNotNull(toDateTime('2025-12-03 00:00:00'))), lessOrEquals(timestamp, assumeNotNull(toDateTime('2025-12-10 23:59:59')))), false), or(equals(event, '$pageview'), equals(event, '$screen')), 1)
    GROUP BY
        session_id,
        breakdown_value)
GROUP BY
    `context.columns.breakdown_value`
HAVING
    and(notEquals(`context.columns.breakdown_value`, NULL), notEquals(`context.columns.breakdown_value`, ''))
ORDER BY
    `context.columns.visitors` DESC,
    `context.columns.views` DESC,
    `context.columns.breakdown_value` ASC
LIMIT 50000
```

# Event and property definitions, and their query usage

Definitions list the events and properties a project knows.
The usage tables record how often queries used each one, so you can tell what people look at and what has no recorded query.

## Event definition (`system.event_definitions`)

One row per event name, from ingestion or defined ahead of time.

### Columns

Column | Type | Nullable | Description
--- | --- | --- | ---
`id` | UUID | NOT NULL | Event definition UUID.
`name` | String | NOT NULL | Event name, e.g. '$pageview' or 'signed_up'.
`created_at` | DateTime | NULL | When the event was first seen or defined.
`last_seen_at` | DateTime | NULL | When the event was last ingested; NULL if it has not been seen since this was tracked.
`description` | String | NULL | Description of the event, written by a person; NULL if nobody described it.
`verified` | Integer | NOT NULL | 1 if a person marked the event as verified, 0 otherwise.
`verified_at` | DateTime | NULL | When a person marked the event as verified.
`verified_by_id` | Integer | NULL | User who marked the event as verified.
`hidden` | Integer | NOT NULL | 1 if a person hid the event from the lists in PostHog, 0 otherwise.
`updated_at` | DateTime | NULL | When a person last edited the event's metadata; NULL if nobody edited it.
`updated_by_id` | Integer | NULL | User who last edited the event's metadata.
`owner_id` | Integer | NULL | User who owns the event; NULL if it has no owner.

## Property definition (`system.property_definitions`)

One row per property name and type.
The same name can exist once per type, and once per group type for group properties.

### Columns

Column | Type | Nullable | Description
--- | --- | --- | ---
`id` | UUID | NOT NULL | Property definition UUID.
`name` | String | NOT NULL | Property name, e.g. '$browser' or 'plan'.
`type` | String | NOT NULL | What the property describes: 'event', 'person', 'group', or 'session'.
`group_type_index` | Integer | NULL | Group type index (0-4) for group properties; join to `system.group_type_mappings`. NULL for other types.
`property_type` | String | NULL | Detected value type: 'String', 'Numeric', 'Boolean', 'DateTime', or 'Duration'. NULL if not detected yet.
`is_numerical` | Integer | NOT NULL | 1 if the property's values can be used in numeric aggregations, 0 otherwise.
`description` | String | NULL | Description of the property, written by a person; NULL if nobody described it.
`verified` | Integer | NOT NULL | 1 if a person marked the property as verified, 0 otherwise.
`verified_at` | DateTime | NULL | When a person marked the property as verified.
`verified_by_id` | Integer | NULL | User who marked the property as verified.
`hidden` | Integer | NOT NULL | 1 if a person hid the property from the lists in PostHog, 0 otherwise.
`updated_at` | DateTime | NULL | When a person last edited the property's metadata; NULL if nobody edited it.
`updated_by_id` | Integer | NULL | User who last edited the property's metadata.

## Event query usage (`system.event_definition_usage`)

Query runs that named an event: insights, dashboard tiles, SQL, and API queries.

### Columns

Column | Type | Nullable | Description
--- | --- | --- | ---
`name` | String | NOT NULL | Event name; joins to `system.event_definitions.name`.
`timestamp` | DateTime | NOT NULL | Start of the hour the queries ran in. Hours are UTC hours, so they start at half past in a timezone that is half an hour off UTC. Bound it with a constant range, such as `timestamp >= now() - INTERVAL 30 DAY`.
`user_id` | Integer | NULL | User who ran the queries; NULL when no user ran them. Count people with `uniq(user_id)`, which skips NULL.
`source` | String | NOT NULL | Where the queries came from: 'web' for a person in the PostHog app, 'api' for an API key, 'mcp' for an agent connected through the MCP server, 'posthog_ai', 'alert', 'subscription', 'export', and the other surfaces PostHog tells apart. Empty when the source is unknown, and for rows recorded before sources were tracked.
`queries` | Integer | NOT NULL | Number of query runs this row covers. Add rows up with `sum(queries)`: `count()` counts rows, not query runs.

## Property query usage (`system.property_definition_usage`)

Query runs that used a property in a filter, a breakdown, or a SQL expression.

### Columns

Column | Type | Nullable | Description
--- | --- | --- | ---
`name` | String | NOT NULL | Property name; joins to `system.property_definitions.name` together with `type`.
`type` | String | NOT NULL | What the property describes: 'event', 'person', 'group', or 'session'; same values as `system.property_definitions.type`.
`group_type_index` | Integer | NULL | Group type index (0-4) for group properties; NULL for other types. NULL never equals NULL in a join, so compare it as `ifNull(u.group_type_index, -1) = ifNull(d.group_type_index, -1)`.
`timestamp` | DateTime | NOT NULL | Start of the hour the queries ran in. Hours are UTC hours, so they start at half past in a timezone that is half an hour off UTC. Bound it with a constant range, such as `timestamp >= now() - INTERVAL 30 DAY`.
`user_id` | Integer | NULL | User who ran the queries; NULL when no user ran them. Count people with `uniq(user_id)`, which skips NULL.
`source` | String | NOT NULL | Where the queries came from: 'web' for a person in the PostHog app, 'api' for an API key, 'mcp' for an agent connected through the MCP server, 'posthog_ai', 'alert', 'subscription', 'export', and the other surfaces PostHog tells apart. Empty when the source is unknown, and for rows recorded before sources were tracked.
`queries` | Integer | NOT NULL | Number of query runs this row covers. Add rows up with `sum(queries)`: `count()` counts rows, not query runs.

### Key Relationships

- **Event usage -> event definitions**: `system.event_definition_usage.name` -> `system.event_definitions.name`
- **Property usage -> property definitions**: `name`, `type` and `group_type_index` together.
  `group_type_index` is NULL for every property that is not a group property, and NULL never equals NULL in a join.
  Compare it as `ifNull(u.group_type_index, -1) = ifNull(d.group_type_index, -1)`.
- **Group properties -> group types**: `group_type_index` -> `system.group_type_mappings.group_type_index`

### Important Notes

- A usage row covers several query runs. Add them up with `sum(queries)`. `count()` counts rows and gives a wrong number.
- Every run counts, including a cached result and each tile of a dashboard refresh.
  A scheduled job can run one query many times, so a high `sum(queries)` does not mean that many people look at the event.
  `uniq(user_id)` counts the people, and is the better signal for "does anyone use this".
- `user_id` is NULL for runs that no user started. `uniq(user_id)` skips those rows.
- `source` says where a run came from. `web` is a person in the PostHog app. `api` is an API key.
  `mcp`, `posthog_ai`, `posthog_code` and `self_driving` are agents. `alert`, `subscription` and `export` are scheduled or exported runs.
  To see what people look at, filter on `source = 'web'`.
  `source` is empty for rows recorded before sources were tracked, so do not filter on it for a period that has such rows.
- Your own queries count too. A query that names an event to check on it adds one run to that event, with your source.
  Reading the usage tables does not add usage.
- Usage rows are kept for 90 days. A definition with no usage row has no recorded query in that time.
- No recorded query does not mean unused. The tables record insights, events tables and SQL queries, wherever they run from.
  They do not record experiment or web analytics queries.
  They also do not record a use that is not a query, such as a cohort, a feature flag, a destination or a workflow.
  Report such a definition as "no recorded queries", and check those uses before you call it unused.
- A query that names more than 50 events, or more than 50 properties, records 50 of them.
- Property usage recording starts later than event usage and can be off for a project.
  Before you report on properties without usage, read `min(timestamp)`, `max(timestamp)` and `sum(queries)` from `system.property_definition_usage`.
  When `sum(queries)` is 0, nothing is recorded: say so, and do not report the properties as unused.
  When the first row is newer than the start of the window you report on, or the last row is days older than its end, say that the window is only partly recorded.
- Usage follows the name, not the definition id. A definition that was deleted and created again keeps the usage of its name.
- An unmatched row of a LEFT JOIN returns 0 for a count and 1970-01-01 for a timestamp, not NULL.
  Filter on the count, and read a timestamp only where the count is above 0.
- `system.property_definitions` and `system.property_definition_usage` leave out the properties that property-level access control hides from you.
- `system.usage_metrics` is unrelated to these tables. It holds the usage metrics a team defines for customer analytics profiles.

---

## Common Query Patterns

**Events that still arrive but have no recorded query in the last 30 days:**

```sql
SELECT d.name, d.last_seen_at
FROM system.event_definitions AS d
LEFT JOIN (
    SELECT name, sum(queries) AS queries
    FROM system.event_definition_usage
    WHERE timestamp >= now() - INTERVAL 30 DAY
    GROUP BY name
) AS u ON u.name = d.name
WHERE d.last_seen_at >= now() - INTERVAL 7 DAY
  AND u.queries = 0
ORDER BY d.last_seen_at DESC
LIMIT 100
```

**Most queried events, with the number of people who queried them:**

```sql
SELECT name, sum(queries) AS queries, uniq(user_id) AS users, max(timestamp) AS last_queried_at
FROM system.event_definition_usage
WHERE timestamp >= now() - INTERVAL 30 DAY
GROUP BY name
ORDER BY users DESC, queries DESC
LIMIT 50
```

**Where the queries of one event come from:**

```sql
SELECT source, sum(queries) AS queries, uniq(user_id) AS users
FROM system.event_definition_usage
WHERE name = 'user signed up'
  AND timestamp >= now() - INTERVAL 30 DAY
GROUP BY source
ORDER BY queries DESC
```

**Weekly trend of one event, to see whether its usage falls:**

```sql
SELECT toStartOfWeek(timestamp, 1) AS week, sum(queries) AS queries, uniq(user_id) AS users
FROM system.event_definition_usage
WHERE name = 'user signed up'
  AND timestamp >= now() - INTERVAL 90 DAY
GROUP BY week
ORDER BY week ASC
```

**The period that property usage is recorded for in this project:**

```sql
SELECT min(timestamp) AS recorded_since, max(timestamp) AS recorded_until, sum(queries) AS queries
FROM system.property_definition_usage
```

**Queries per property, with the properties that have none:**

```sql
SELECT d.name, d.type, d.group_type_index, u.queries, u.users
FROM system.property_definitions AS d
LEFT JOIN (
    SELECT name, type, group_type_index, sum(queries) AS queries, uniq(user_id) AS users
    FROM system.property_definition_usage
    WHERE timestamp >= now() - INTERVAL 30 DAY
    GROUP BY name, type, group_type_index
) AS u
    ON u.name = d.name
    AND u.type = d.type
    AND ifNull(u.group_type_index, -1) = ifNull(d.group_type_index, -1)
WHERE d.type = 'event'
ORDER BY u.queries ASC
LIMIT 100
```

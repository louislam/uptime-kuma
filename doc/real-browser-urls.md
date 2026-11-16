# Real-browser URL storage and API

Real-browser monitors use `url` as the only destination field. Authenticated API
writes accept a URL string or an array of 1–25 HTTP(S) URL strings. Reads return a
string for one destination and an ordered array for multiple destinations. Order
and duplicates are preserved. Other monitor types continue to use strings or null;
arrays are rejected. This deliberately changes the experimental multi-URL API,
which previously used `config.browserUrls`.

The database keeps individual URLs unchanged (apart from trimming outer whitespace)
and multiple URLs as quoted CSV, doubling embedded quotes. CSV is internal: a string
in an API request always means one URL. Individual form inputs preserve literal
commas. The separate bulk input interprets commas, semicolons and whitespace as
separators.

The implementation adopts the permitted **25 destination limit**, rather than 50,
and caps serialized URLs at **65,535 UTF-8 bytes**. Twenty-five URLs with 1,500-byte
paths fit the existing MariaDB/MySQL TEXT column. This avoids a LONGTEXT migration
and its rollback; SQLite enforces the same application limit. A smaller count alone
cannot guarantee arbitrary URLs fit, so byte validation remains required.

Metrics, notifications, certificate helpers and public status links use the first
destination. The heartbeat message identifies the destination actually checked.
Public `sendUrl` and `customUrl` behavior is preserved. Clones receive independent
rotation state. Failed checks keep the current destination.

## Converting experimental local data

Back up the database and stop the application before conversion. On Node 26:

```sh
node --import=tsx extra/convert-browser-urls.mjs /absolute/path/to/knex-config.json
```

The JSON file contains a Knex connection configuration, for example:

```json
{"client":"better-sqlite3","connection":{"filename":"/absolute/path/to/kuma.db"},"useNullAsDefault":true}
```

For MariaDB/MySQL use `client: "mysql2"` and the appropriate host, database, user and
password in `connection`. Keep this credentials file private.

This explicit tool only converts real-browser rows containing `config.browserUrls`.
It removes that key, preserves other config values and coherent rotation state, and
initializes invalid rotation state. Conversion runs in a transaction; invalid data
aborts everything with the monitor ID. Lists over 25 or 65,535 bytes require operator
correction first. Running the tool again changes nothing. Runtime has no fallback
to the old list. Databases from master with individual URLs require no conversion.

Before downgrading to an application that cannot read CSV, export and convert each
multi-URL monitor to a single destination while running the new application. Merely
reverting application code is incompatible with persisted multi-URL monitors.

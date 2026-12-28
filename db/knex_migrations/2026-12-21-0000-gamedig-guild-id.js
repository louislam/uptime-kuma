exports.up = function (knex) {
    return knex.schema.alterTable("monitor", function (table) {
        table.text("gamedig_guild_id").defaultTo(null);
    });
};

exports.down = function (knex) {
    return knex.schema.alterTable("monitor", function (table) {
        table.dropColumn("gamedig_guild_id");
    });
};

exports.up = async (knex) => {
    await knex.schema.alterTable("monitor", (table) => {
        table.text("browser_urls");
        table.integer("browser_url_index").notNullable().defaultTo(0);
        table.string("browser_url_revision", 36);
    });
};

exports.down = async (knex) => {
    await knex.schema.alterTable("monitor", (table) => {
        table.dropColumn("browser_urls");
        table.dropColumn("browser_url_index");
        table.dropColumn("browser_url_revision");
    });
};

exports.up = async (knex) => {
    await knex.schema.alterTable("monitor", (table) => {
        table.json("browser_urls").nullable().alter();
    });
};

exports.down = async (knex) => {
    await knex.schema.alterTable("monitor", (table) => {
        table.text("browser_urls").nullable().alter();
    });
};

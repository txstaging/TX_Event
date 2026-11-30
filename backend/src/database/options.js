'use strict';

/** Builds the Sequelize constructor options from the central config. */
function buildSequelizeOptions(config) {
  const options = {
    dialect: 'postgres',
    logging: config.db.logging ? (sql) => console.log(sql) : false,
    pool: { max: config.db.poolMax, min: 0, idle: 10000, acquire: 30000 },
    define: {
      underscored: true, // camelCase attributes <-> snake_case columns
      timestamps: true,
      freezeTableName: true,
    },
    timezone: '+00:00', // timestamps are always stored/handled in UTC (SRS §9.3)
    dialectOptions: config.db.ssl ? { ssl: { require: true, rejectUnauthorized: false } } : {},
  };

  if (!config.db.url) {
    Object.assign(options, {
      host: config.db.host,
      port: config.db.port,
      database: config.db.name,
      username: config.db.user,
      password: config.db.password,
    });
  }
  return options;
}

module.exports = { buildSequelizeOptions };

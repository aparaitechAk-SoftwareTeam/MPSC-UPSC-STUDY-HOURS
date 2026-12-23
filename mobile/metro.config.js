// Learn more https://docs.expo.io/guides/customizing-metro
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Constrain Metro worker threads to 1 to prevent OOM on RAM-constrained machines
config.maxWorkers = 1;

module.exports = config;

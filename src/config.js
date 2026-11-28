const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, '..', 'credentials.json');

let config = null;

const loadConfig = () => {
  if (config) return config;

  const content = fs.readFileSync(CONFIG_PATH, 'utf-8');
  config = JSON.parse(content);
  return config;
};

const getGoogleCredentials = () => {
  const cfg = loadConfig();
  return cfg.installed;
};

const getCalendarConfig = () => {
  const cfg = loadConfig();
  return cfg.config;
};

const getSlackConfig = () => {
  const cfg = loadConfig();
  if (!cfg.slack) {
    throw new Error('Slack configuration not found in credentials.json');
  }
  return cfg.slack;
};

const getNotionConfig = () => {
  const cfg = loadConfig();
  if (!cfg.notion) {
    throw new Error('Notion configuration not found in credentials.json');
  }
  return cfg.notion;
};

// Local classifier (llama-server on the Echo): { baseUrl, timeoutMs }; null when not configured
const getLocalModelConfig = () => loadConfig().localModel || null;

// Name used to personalize digests; null when not configured
const getUserName = () => loadConfig().user?.name?.trim() || null;

module.exports = {
  loadConfig,
  getGoogleCredentials,
  getCalendarConfig,
  getSlackConfig,
  getNotionConfig,
  getLocalModelConfig,
  getUserName
};

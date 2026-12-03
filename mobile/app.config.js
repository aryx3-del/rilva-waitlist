module.exports = ({ config }) => {
  if (process.env.EXPO_PUBLIC_RILVA_VARIANT !== 'preview') return config;
  return {
    ...config,
    name: 'Rilva Preview',
    scheme: 'rilva-preview',
    android: { ...config.android, package: 'com.rilva.app.preview', googleServicesFile: './google-services-preview.json' },
  };
};

module.exports = function(api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    // Add this to handle Flow syntax in node_modules
    plugins: [
      '@babel/plugin-syntax-flow'
    ]
  };
};
// app.config.ts reads the repository .env and selects the values for each target.
process.env.EXPO_NO_DOTENV = '1';
await import('expo/bin/cli');

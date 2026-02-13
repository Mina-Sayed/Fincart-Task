import pino from 'pino';

export const createLogger = (nodeEnv: string) => {
  return pino({
    name: 'fincart-gateway',
    level: nodeEnv === 'production' ? 'info' : 'debug'
  });
};

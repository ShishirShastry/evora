import base from './playwright.config';
export default { ...base, use: { ...base.use, channel: undefined, launchOptions: { executablePath: '/usr/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] } } };

import { createHandler } from './rilva-api.mjs';
import { monitorTraffic } from './lib/traffic-monitor.mjs';
export default monitorTraffic('voice', createHandler({ voiceOnly: true }));

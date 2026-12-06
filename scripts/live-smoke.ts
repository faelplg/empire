import { startServer } from '../src/server';
import type { buildOverview } from '../src/overview';

const started = performance.now();
const server = startServer({host:'127.0.0.1',port:0});
const elapsedSeconds = () => Number(((performance.now()-started)/1000).toFixed(3));
try {
  const response = await fetch(`http://127.0.0.1:${server.port}/api/projections`);
  if (response.status !== 200) {
    console.log(JSON.stringify({status:response.status,elapsedSeconds:elapsedSeconds(),error:'Snapshot read failed'}));
    process.exitCode = 1;
  } else {
    const overview = await response.json() as ReturnType<typeof buildOverview>;
    const {n,cap,draftCount,oldest} = overview.waitingOnRafael;
    console.log(JSON.stringify({status:response.status,elapsedSeconds:elapsedSeconds(),waitingOnRafael:{
      n,cap,draftCount,oldest:oldest ? {repository:oldest.repository,number:oldest.number,url:oldest.url,createdAt:oldest.createdAt} : null,
    }}));
  }
} catch {
  console.log(JSON.stringify({status:null,elapsedSeconds:elapsedSeconds(),error:'Live smoke request failed'}));
  process.exitCode = 1;
} finally {
  server.stop(true);
}

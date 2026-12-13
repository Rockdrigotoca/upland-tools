// Runs the goals planner (goals.js) off the page, so working it out does not freeze it.
importScripts('goals.js');
onmessage = e => {
  const {key, items, craft, city, route, own, saved} = e.data;
  try{ const {list, memory} = TroveGoals.compute(items, craft, city, route, own, saved); postMessage({key, res:list, memory}); }catch(err){ console.error(err); postMessage({key, res:null}); }
};

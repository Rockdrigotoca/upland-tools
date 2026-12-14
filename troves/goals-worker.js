// Runs the goals planner (goals.js) off the page, so working it out does not freeze it.
importScripts('goals.js');
onmessage = e => {
  const {key, items, craft, city, route, own, saved, target, extras, recipes} = e.data;
  if(extras){ try{ postMessage({key, extras:TroveGoals.extras(items, recipes, craft, city, route, own, extras)}); }catch(err){ console.error(err); postMessage({key, extras:null}); } return; }
  try{ const {list, memory, options} = TroveGoals.compute(items, craft, city, route, own, saved, target); postMessage({key, res:list, memory, options}); }catch(err){ console.error(err); postMessage({key, res:null}); }
};

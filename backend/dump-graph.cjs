const { RagService } = require('./dist/rag/rag.service');
const stub = new Proxy({}, { get: () => async () => ({}) });
const rag = new RagService(stub, stub, stub, stub, stub);
(async () => {
  for (const [name, graph] of rag.graphs) {
    console.log('##### ' + name);
    console.log((await graph.getGraphAsync()).drawMermaid());
    console.log('');
  }
  console.log('##### RECALL_SUB');
  console.log((await rag.recallSubgraph.getGraphAsync()).drawMermaid());
  console.log('##### GRADE_SUB');
  console.log((await rag.gradeSubgraph.getGraphAsync()).drawMermaid());
})().catch(e => { console.error('ERR', e.message); process.exit(1); });

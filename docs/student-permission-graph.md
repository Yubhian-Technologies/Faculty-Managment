# Student permissions: knowledge graph

A graph of how the module works, in Neo4j Aura. It is built from the source code and the module's rule note; it holds no student data.

## Load or refresh it

```bash
npx tsx scripts/student-permission-graph.mts                                              # preview, sends nothing
npx tsx --env-file=<aura credentials file> scripts/student-permission-graph.mts --apply   # load
```

Keep the credentials file outside the repository. A load replaces only nodes labelled `SPGraph`. Run it from a checkout with the latest code.

## What is in it

| Node | Meaning |
|---|---|
| `File`, `TestFile` | Module files, the files they use and the files that use them (`layer`, `inModule`) |
| `Function` | Top-level functions and constants |
| `ApiRoute` | Routes with their methods |
| `State`, `Action`, `Stage`, `Role` | The request lifecycle and who may do what |
| `PermissionGroup`, `PermissionType` | What can be applied for |
| `Collection` | Firestore collections |
| `Rule`, `Bug` | Design rules and known bugs |

Main relationships: `IMPORTS`, `TESTS`, `DEFINES`, `USES`, `USES_COLLECTION`, `SERVES`, `HANDLES`, `CALLS_API`, `ALLOWS`, `TRANSITIONS_TO {action}`, `MAY`, `ABOUT`, `AFFECTS`.

Read from the code: files, functions, routes, lifecycle, stages, types, rules. Written by hand in the script (update them when they change): who may do what (`MAY`) and the bug list. `USES` and `USES_COLLECTION` come from names in the source, so treat them as a guide, not a proof.

## Questions to ask it

What breaks if this file changes?

```cypher
MATCH (f:File {name:'src/lib/studentAttendance/onDuty.ts'})<-[:IMPORTS*1..2]-(d:File) RETURN DISTINCT d.name, d.layer
```

Which tests cover it?

```cypher
MATCH (t:TestFile)-[:TESTS]->(f:File {name:'src/lib/studentPermissions/kind.ts'}) RETURN t.name
```

Who touches an attendance collection?

```cypher
MATCH (fn:Function)-[r:USES_COLLECTION]->(c:Collection {name:'programmeAttendance'}) RETURN fn.name, fn.file, r.writesInSameFunction
```

How does a request get from Pending to Verified?

```cypher
MATCH p=shortestPath((:State {name:'PENDING'})-[:TRANSITIONS_TO*]->(:State {name:'PROOF_VERIFIED'})) RETURN p
```

What is still open, and where?

```cypher
MATCH (b:Bug {open:true}) OPTIONAL MATCH (b)-[:AFFECTS]->(f) RETURN b.number, b.summary, collect(f.name) ORDER BY b.number
```

Which rules apply to a file?

```cypher
MATCH (r:Rule)-[:ABOUT]->(:File {name:'src/lib/studentAttendance/onDuty.ts'}) RETURN r.name, r.text
```

See the whole lifecycle:

```cypher
MATCH (a:State)-[r:TRANSITIONS_TO]->(b:State) RETURN a, r, b
```

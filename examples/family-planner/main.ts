import { query, queryToObject, type TQuery } from "../../src/core/client/mod.ts";
import type { Graph } from "./schema.ts";
import { server } from "./server.ts";

const q = query<{ Graph: Graph }>();

async function executeQuery<R>(query: TQuery<R>): Promise<R> {
  return await server(queryToObject(query));
}

const membersIds = await executeQuery(q.Graph.members.list());
console.log(
  "Member ids:\n",
  membersIds.map((m) => m.id),
);

const homer = await executeQuery(q.Graph.members.create("Homer"));
console.log({ homerId: homer.id });
const marge = await executeQuery(q.Graph.members.create("Marge"));
console.log({ margeId: marge.id });
const bart = await executeQuery(q.Graph.members.create("Bart"));
console.log({ bartId: bart.id });
const lisa = await executeQuery(q.Graph.members.create("Lisa"));
console.log({ lisaId: lisa.id });
const maggie = await executeQuery(q.Graph.members.create("Maggie"));
console.log({ maggieId: maggie.id });

const members = await executeQuery(q.Graph.members.list());
console.log(
  "Members:\n",
  members.map((m) => ({ id: m.id, name: m.name })),
);

const createdEvents = await executeQuery(
  q.Graph.events.createMany([
    { memberId: bart.id, title: "School", day: "Monday" },
    { memberId: lisa.id, title: "School", day: "Monday" },
    { memberId: homer.id, title: "Work", day: "Monday" },
    { memberId: marge.id, title: "Work", day: "Monday" },
    { memberId: lisa.id, title: "Read books", day: "Monday" },
    { memberId: marge.id, title: "Grocery shopping", day: "Monday" },

    { memberId: bart.id, title: "School", day: "Tuesday" },
    { memberId: lisa.id, title: "School", day: "Tuesday" },
    { memberId: homer.id, title: "Work", day: "Tuesday" },
    { memberId: marge.id, title: "Work", day: "Tuesday" },
    { memberId: homer.id, title: "Eat donuts", day: "Tuesday" },

    { memberId: bart.id, title: "School", day: "Wednesday" },
    { memberId: lisa.id, title: "School", day: "Wednesday" },
    { memberId: homer.id, title: "Work", day: "Wednesday" },
    { memberId: marge.id, title: "Work", day: "Wednesday" },
    { memberId: marge.id, title: "Buy more donuts", day: "Wednesday" },

    { memberId: bart.id, title: "School", day: "Thursday" },
    { memberId: lisa.id, title: "School", day: "Thursday" },
    { memberId: homer.id, title: "Work", day: "Thursday" },
    { memberId: marge.id, title: "Work", day: "Thursday" },
    { memberId: bart.id, title: "Skateboarding", day: "Thursday" },

    { memberId: bart.id, title: "School", day: "Friday" },
    { memberId: lisa.id, title: "School", day: "Friday" },
    { memberId: homer.id, title: "Work", day: "Friday" },
    { memberId: marge.id, title: "Work", day: "Friday" },
    { memberId: homer.id, title: "Watch a movie", day: "Friday" },
    { memberId: marge.id, title: "Watch a movie", day: "Friday" },
    { memberId: bart.id, title: "Watch a movie", day: "Friday" },
    { memberId: lisa.id, title: "Watch a movie", day: "Friday" },
  ]),
);
console.log(
  "Created events ids:",
  createdEvents.map((e) => e.id),
);

const events = await executeQuery(q.Graph.events.list({}, { pageSize: 5, page: 1 }));
console.log("Events:\n", {
  total: events.total,
  data: events.data.map((e) => ({
    id: e.id,
    title: e.title,
    day: e.day,
    memberName: e.member.name,
  })),
});

function listEvents(page: number) {
  return q.Graph.events.list({}, { pageSize: 5, page });
}

const page1 = await executeQuery(listEvents(1));
console.log("Page 1:\n", {
  total: page1.total,
  data: page1.data.map((e) => ({ id: e.id, title: e.title, day: e.day })),
});

const page2 = await executeQuery(listEvents(2));
console.log("Page 2:\n", {
  total: page2.total,
  data: page2.data.map((e) => ({ id: e.id, title: e.title, day: e.day })),
});

import { byLocation, codeAlert, fmtLocation, gapMatches, storeDate, visitDays } from "./storeUtils";

test("Perth early shift uses the local date and exact days remaining", () => {
  const today = storeDate("Australia/Perth", new Date("2026-12-18T21:00:00Z"));
  expect(today).toBe("2026-12-19");
  expect(visitDays(today)).toEqual(["Saturday", "Sunday"]);
  expect(codeAlert("2026-12-18", today).days).toBe(-1);
  expect(codeAlert(today, today).label).toBe("Remove today");
  expect(codeAlert("2026-12-20", today).label).toBe("1 day left");
  expect(codeAlert("2027-01-02", today).days).toBe(14);
  expect(codeAlert("2027-01-03", today)).toBeNull();
  expect(codeAlert(null, today)).toBeNull();
});

test("the priority list agrees with Today and excludes finished gaps", () => {
  const gaps = ["open","missed","ordered","awaiting_arrival","deletion_followup","deletion_confirmed"]
    .map(status => ({ status, priority: status === "missed" ? "normal" : "high" }));
  const list = f => gaps.filter(g => gapMatches(g, f)).map(g => g.status);
  expect(list("priority")).toEqual(["open","missed","awaiting_arrival","deletion_followup"]);
  expect(list("active")).toEqual(list("priority"));
  expect(list("ordered")).toEqual(["ordered"]);
  expect(list("all")).not.toContain("deletion_confirmed");
  expect(gapMatches({status:"open", priority:"normal"}, "priority")).toBe(false);
});

test("shelf walk sorts numerically, then by bay, with unknown locations last", () => {
  const gaps = [{}, {aisle:"10"}, {aisle:"2",bay:"11"}, {aisle:"2",bay:"3"}, {aisle:"2"}];
  expect(gaps.sort(byLocation).map(g => fmtLocation(g.aisle,g.bay))).toEqual([
    "Aisle 2 · Bay 3","Aisle 2 · Bay 11","Aisle 2","Aisle 10",""
  ]);
  expect(fmtLocation("DY","4",[{code:"DY",label:"Dairy"}])).toBe("Dairy · Bay 4");
});

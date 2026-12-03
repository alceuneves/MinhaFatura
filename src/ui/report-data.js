function addConsumption(group, amount) {
  group.net += amount;
  group.spent += Math.max(amount, 0);
  group.credits += Math.min(amount, 0);
  group.count++;
}

function groupConsumption(rows, personId = null, withShares = false) {
  const groups = new Map();
  for (const row of rows) {
    if (!row.included || (personId !== null && !Object.hasOwn(row.shares, personId))) continue;
    const name = row.category || 'Sem categoria';
    const amount = personId === null ? row.amount : row.shares[personId];
    if (!groups.has(name)) groups.set(name, { name, spent: 0, credits: 0, net: 0, count: 0 });
    const group = groups.get(name);
    addConsumption(group, amount);
    if (withShares) {
      group.shares ??= {};
      for (const [id, value] of Object.entries(row.shares)) {
        group.shares[id] ??= { spent: 0, credits: 0, net: 0, count: 0 };
        addConsumption(group.shares[id], value);
      }
    }
  }
  return [...groups.values()].sort((a, b) => b.spent - a.spent || a.name.localeCompare(b.name, 'pt-BR'));
}

if (typeof module === 'object') module.exports = { groupConsumption };

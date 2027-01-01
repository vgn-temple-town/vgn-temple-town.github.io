// Sports 2027 categories, shared by the public form and the committee dashboard. The database checks the same list.
const common = ['Cricket', 'Badminton', 'Chess', 'Carrom'];
export const SPORTS = { Kids: common, Girls: common, Men: common, Women: ['Chess', 'Carrom', 'Badminton', 'Tennikoit'] };
export const ALL_SPORTS = [...common, 'Tennikoit'];

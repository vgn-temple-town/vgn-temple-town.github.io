// Sports 2027 categories, shared by the public form and the committee dashboard. The database checks the same list and ages.
const men = ['Cricket', 'Badminton', 'Chess', 'Carrom'], women = ['Chess', 'Carrom', 'Badminton', 'Tennikoit'];
export const SPORTS = { Kids: men, Girls: women, Men: men, Women: women };
export const ALL_SPORTS = [...men, 'Tennikoit'];
export const AGES = { Kids: [5, 13], Girls: [5, 13], Men: [14, 100], Women: [14, 100] };
// Kids and Girls play in two age groups, worked out from the age entered
export const GROUPS = ['Kids 5–8', 'Kids 9–13', 'Girls 5–8', 'Girls 9–13', 'Men', 'Women'];
export const groupOf = (category, age) => AGES[category][1] === 13 ? `${category} ${age <= 8 ? '5–8' : '9–13'}` : category;

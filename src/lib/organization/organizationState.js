/** Whether an organization is switched off or deleted: nobody works in it then. Needs its `status` and `deletedAt`. */
export const isOff = (organization) => organization?.status === 'inactive' || Boolean(organization?.deletedAt);

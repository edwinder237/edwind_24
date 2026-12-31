/** Whether an organization is switched off or deleted: nobody works in it then. Needs its `status` and `deletedAt`. */
export const isOff = (organization) => organization?.status === 'inactive' || Boolean(organization?.deletedAt);

/** Deleted, or on its way: `deletionStartedAt` is noted in its info before the first person is deleted */
export const isDeleted = (organization) => Boolean(organization.deletedAt || organization.info?.deletionStartedAt);

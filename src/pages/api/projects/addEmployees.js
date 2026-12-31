import { createHandler } from '../../../lib/api/createHandler';
import { requireList } from '../../../lib/api/requestFields.js';

export default createHandler({
  scope: 'org',
  POST: async (req, res) => {
    const { newEmployee, employees } = req.body;

    const result = {
      employees: [...requireList(employees, 'The list of employees'), newEmployee]
    };
    return res.status(200).json({ ...result });
  }
});

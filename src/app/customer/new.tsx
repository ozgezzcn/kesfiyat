import { CustomerForm } from '../../features/customers/CustomerForm';
import { EMPTY_CUSTOMER } from '../../domain/customers/customers';

export default function NewCustomer() {
  return <CustomerForm mode="create" initial={EMPTY_CUSTOMER} />;
}

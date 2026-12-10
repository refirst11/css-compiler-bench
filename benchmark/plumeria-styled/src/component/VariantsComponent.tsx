import * as css from "@plumeria/core";
import { styled } from "@plumeria/react";

const Box = styled.div({
  padding: "8px",
  fontSize: "16px",
  color: "blue",
  borderColor: "blue",
  borderStyle: "solid",
  borderWidth: "1px",
  borderRadius: "4px",
});

const styles = css.create({
  red: {
    color: "red",
    borderColor: "red",
  },
});

const Container = styled.div({
  marginBottom: "0.5rem",
  ":last-child": {
    marginBottom: 0,
  },
  "@media screen and (min-width: 800px)": {
    marginBottom: "0.75rem",
  },
});

type VariantsComponentProps = {
  isRed?: boolean;
};

const VariantsComponent = ({ isRed }: VariantsComponentProps) => {
  return (
    <>
      <Box sx={[isRed && styles.red]}>Hello from Benchmark!</Box>
      <div>
        <Container>First</Container>
        <Container>Second</Container>
        <Container>Last</Container>
      </div>
    </>
  );
};

export default VariantsComponent;

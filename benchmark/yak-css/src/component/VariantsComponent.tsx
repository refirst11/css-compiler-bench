import { css } from "@yak/react";

const container = css`
  margin-bottom: 0.5rem;

  &:last-child {
    margin-bottom: 0;
  }

  @media screen and (min-width: 800px) {
    margin-bottom: 0.75rem;
  }
`;

type VariantsComponentProps = {
  isRed?: boolean;
};

const VariantsComponent = ({ isRed }: VariantsComponentProps) => (
  <>
    <div
      css={css`
        padding: 8px;
        font-size: 16px;
        ${isRed
          ? css`
              color: red;
              border-color: red;
            `
          : css`
              color: blue;
              border-color: blue;
            `};
        border-style: solid;
        border-width: 1px;
        border-radius: 4px;
      `}
    >
      Hello from Benchmark!
    </div>
    <div>
      <div
        css={css`
          ${container}
        `}
      >
        First
      </div>
      <div
        css={css`
          ${container}
        `}
      >
        Second
      </div>
      <div
        css={css`
          ${container}
        `}
      >
        Last
      </div>
    </div>
  </>
);

export default VariantsComponent;
